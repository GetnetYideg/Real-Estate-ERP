import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import {
  BillingSettings,
  InvoiceLineType,
  InvoiceStatus,
  InvoiceType,
  LeaseStatus,
  Prisma,
} from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import {
  addDays,
  diffDays,
  formatCalendarDate,
  formatMoneyMinorUnits,
  getTodayCalendarDate,
  parseCalendarDate,
} from '../common/utils/date.util';
import { calculateProratedAmount } from '../common/utils/money.util';
import { AppConfig } from '../config/configuration';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { BillingSettingsService } from './billing-settings.service';
import { BillingEvent, InvoiceIssuedEvent } from './billing.events';
import { recomputeInvoiceStatus } from './invoice-transitions';
import { NumberSequenceService } from './number-sequence.service';

export interface BillingPeriodSpec {
  periodStart: Date;
  periodEnd: Date;
  dueDate: Date;
  amount: number;
  isProrated: boolean;
  occupiedDays: number;
  daysInMonth: number;
  description: string;
}

export interface InvoiceGenerationSummary {
  runDate: string;
  created: number;
  skipped: number;
  failed: number;
}

const OCCUPYING_LEASE_STATUSES: LeaseStatus[] = [LeaseStatus.ACTIVE, LeaseStatus.EXPIRING];

/**
 * Pure calendar-month period generator for a lease up to `today + leadDays`.
 * Never generates periods beyond `lease.endDate`.
 * Proration formula: round_half_up(monthlyRent * occupiedDays / daysInMonth).
 */
export function computeDueBillingPeriods(params: {
  leaseStart: Date;
  leaseEnd: Date;
  billingDay: number;
  rentAmount: number;
  today: Date;
  leadDays: number;
}): BillingPeriodSpec[] {
  const start = parseCalendarDate(params.leaseStart);
  const end = parseCalendarDate(params.leaseEnd);
  const today = parseCalendarDate(params.today);

  if (end.getTime() < start.getTime()) {
    return [];
  }

  const periods: BillingPeriodSpec[] = [];
  let cursorYear = start.getUTCFullYear();
  let cursorMonth = start.getUTCMonth();

  const endYear = end.getUTCFullYear();
  const endMonth = end.getUTCMonth();

  while (cursorYear < endYear || (cursorYear === endYear && cursorMonth <= endMonth)) {
    const monthStart = new Date(Date.UTC(cursorYear, cursorMonth, 1));
    const daysInMonth = new Date(Date.UTC(cursorYear, cursorMonth + 1, 0)).getUTCDate();
    const monthEnd = new Date(Date.UTC(cursorYear, cursorMonth, daysInMonth));

    const periodStart = start.getTime() > monthStart.getTime() ? start : monthStart;
    const periodEnd = end.getTime() < monthEnd.getTime() ? end : monthEnd;

    const clampedBillingDay = Math.min(Math.max(1, params.billingDay), daysInMonth);
    const dueDate = new Date(Date.UTC(cursorYear, cursorMonth, clampedBillingDay));
    const windowOpenDate = addDays(dueDate, -params.leadDays);

    if (windowOpenDate.getTime() <= today.getTime()) {
      const occupiedDays = diffDays(periodStart, periodEnd) + 1;
      const isProrated =
        periodStart.getTime() > monthStart.getTime() || periodEnd.getTime() < monthEnd.getTime();
      const amount = isProrated
        ? calculateProratedAmount(params.rentAmount, occupiedDays, daysInMonth)
        : params.rentAmount;

      const monthLabel = `${cursorYear}-${String(cursorMonth + 1).padStart(2, '0')}`;
      const description = isProrated
        ? `Prorated rent for ${monthLabel} (${occupiedDays}/${daysInMonth} days)`
        : `Monthly rent for ${monthLabel}`;

      periods.push({
        periodStart,
        periodEnd,
        dueDate,
        amount,
        isProrated,
        occupiedDays,
        daysInMonth,
        description,
      });
    }

    cursorMonth += 1;
    if (cursorMonth > 11) {
      cursorMonth = 0;
      cursorYear += 1;
    }
  }

  return periods;
}

@Injectable()
export class InvoiceGenerationService {
  private readonly logger = new Logger(InvoiceGenerationService.name);
  private readonly timezone: string;
  private readonly locale: string;
  private readonly nodeEnv: string;
  private readonly enableManualJobs: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly billingSettingsService: BillingSettingsService,
    private readonly numberSequence: NumberSequenceService,
    private readonly auditService: AuditService,
    private readonly mailService: MailService,
    private readonly eventEmitter: EventEmitter2,
    private readonly configService: ConfigService,
  ) {
    const app = this.configService.get<AppConfig['app']>('app');
    this.timezone = app?.timezone ?? 'UTC';
    this.locale = app?.locale ?? 'en-US';
    this.nodeEnv = this.configService.get<string>('nodeEnv') ?? 'development';
    this.enableManualJobs = app?.enableManualJobs ?? this.nodeEnv !== 'production';
  }

  @Cron('0 2 * * *', {
    name: 'billing-daily-invoices',
    timeZone: process.env.APP_TIMEZONE || 'UTC',
  })
  async handleDailyCron(): Promise<void> {
    if (this.nodeEnv === 'test') {
      return;
    }
    await this.runDaily();
  }

  async runManual(dateInput?: string): Promise<InvoiceGenerationSummary> {
    if (!this.enableManualJobs) {
      throw new ForbiddenException('Manual invoice generation is disabled.');
    }
    return this.runDaily(dateInput);
  }

  /**
   * Idempotent daily rent invoice generator.
   * Each invoice executes inside its own transaction so one failure never blocks the rest.
   */
  async runDaily(todayInput?: string | Date): Promise<InvoiceGenerationSummary> {
    const today = todayInput ? parseCalendarDate(todayInput) : getTodayCalendarDate(this.timezone);
    const runDate = formatCalendarDate(today);
    const settings = await this.billingSettingsService.getSettings();

    const leases = await this.prisma.lease.findMany({
      where: {
        status: { in: OCCUPYING_LEASE_STATUSES },
      },
      include: {
        tenant: { include: { user: { select: { email: true } } } },
      },
    });

    let created = 0;
    let skipped = 0;
    let failed = 0;

    for (const lease of leases) {
      const periods = computeDueBillingPeriods({
        leaseStart: lease.startDate,
        leaseEnd: lease.endDate,
        billingDay: lease.billingDay,
        rentAmount: lease.rentAmount,
        today,
        leadDays: settings.invoiceLeadDays,
      });

      for (const period of periods) {
        try {
          const issued = await this.prisma.$transaction(async (tx) => {
            return this.createRentInvoiceInTx(tx, lease, period, settings, today, null);
          });

          if (!issued) {
            skipped += 1;
            continue;
          }

          created += 1;
          this.eventEmitter.emit(BillingEvent.INVOICE_ISSUED, issued.event);
          await this.mailService.sendInvoiceIssuedEmail({
            to: lease.tenant.user.email,
            tenantName: lease.tenant.name,
            invoiceNumber: issued.event.invoiceNumber,
            dueDate: issued.event.dueDate,
            totalFormatted: formatMoneyMinorUnits(
              issued.event.totalAmount,
              lease.currency,
              this.locale,
            ),
            balanceFormatted: formatMoneyMinorUnits(issued.balance, lease.currency, this.locale),
            type: InvoiceType.RENT,
          });
        } catch (error) {
          failed += 1;
          const msg = error instanceof Error ? error.message : 'Unknown error';
          this.logger.error(`Failed to generate invoice for lease ${lease.id}: ${msg}`);
        }
      }
    }

    this.logger.log(
      `Daily invoice job (${runDate}, tz=${this.timezone}): created=${created}, skipped=${skipped}, failed=${failed}`,
    );

    return { runDate, created, skipped, failed };
  }

  /**
   * Called inside the Phase 3 lease activation transaction.
   * Issues a DEPOSIT invoice (for non-renewal deposits > 0) and the first RENT invoice
   * if its generation window has arrived.
   *
   * Returns domain events for the caller to emit strictly AFTER the outer transaction commits.
   */
  async handleLeaseActivation(
    tx: Prisma.TransactionClient,
    lease: {
      id: string;
      tenantId: string;
      startDate: Date;
      endDate: Date;
      rentAmount: number;
      depositAmount: number;
      billingDay: number;
      currency: string;
      renewedFromLeaseId: string | null;
    },
    options: { createDepositInvoice: boolean; actorUserId: string | null; today?: Date },
  ): Promise<InvoiceIssuedEvent[]> {
    const settings = await this.billingSettingsService.getSettings(tx);
    const today = options.today
      ? parseCalendarDate(options.today)
      : getTodayCalendarDate(this.timezone);
    const emitted: InvoiceIssuedEvent[] = [];

    if (options.createDepositInvoice && lease.depositAmount > 0) {
      const depEvent = await this.createDepositInvoiceInTx(
        tx,
        lease,
        settings,
        today,
        options.actorUserId,
      );
      if (depEvent) {
        emitted.push(depEvent);
      }
    }

    const duePeriods = computeDueBillingPeriods({
      leaseStart: lease.startDate,
      leaseEnd: lease.endDate,
      billingDay: lease.billingDay,
      rentAmount: lease.rentAmount,
      today,
      leadDays: settings.invoiceLeadDays,
    });

    for (const period of duePeriods) {
      const issued = await this.createRentInvoiceInTx(
        tx,
        lease,
        period,
        settings,
        today,
        options.actorUserId,
      );
      if (issued) {
        emitted.push(issued.event);
      }
    }

    return emitted;
  }

  private async createDepositInvoiceInTx(
    tx: Prisma.TransactionClient,
    lease: {
      id: string;
      startDate: Date;
      depositAmount: number;
      currency: string;
    },
    settings: BillingSettings,
    today: Date,
    actorUserId: string | null,
  ): Promise<InvoiceIssuedEvent | null> {
    const existing = await tx.invoice.findFirst({
      where: { leaseId: lease.id, type: InvoiceType.DEPOSIT },
      select: { id: true },
    });
    if (existing) {
      return null;
    }

    const invoiceNumber = await this.numberSequence.nextInvoiceNumber(
      tx,
      settings.invoiceNumberPrefix,
      today.getUTCFullYear(),
    );

    const invoice = await tx.invoice.create({
      data: {
        invoiceNumber,
        leaseId: lease.id,
        periodStart: parseCalendarDate(lease.startDate),
        periodEnd: parseCalendarDate(lease.startDate),
        issueDate: today,
        dueDate: parseCalendarDate(lease.startDate),
        amount: lease.depositAmount,
        lateFeeAmount: 0,
        totalAmount: lease.depositAmount,
        paidAmount: 0,
        balance: lease.depositAmount,
        status: InvoiceStatus.ISSUED,
        type: InvoiceType.DEPOSIT,
        lines: {
          create: {
            description: 'Security deposit',
            amount: lease.depositAmount,
            type: InvoiceLineType.ADJUSTMENT,
          },
        },
      },
    });

    await this.auditService.log(
      {
        userId: actorUserId,
        action: AuditAction.INVOICE_ISSUED,
        entity: 'Invoice',
        entityId: invoice.id,
        after: {
          invoiceNumber: invoice.invoiceNumber,
          leaseId: lease.id,
          type: InvoiceType.DEPOSIT,
          totalAmount: invoice.totalAmount,
          triggeredBy: actorUserId ? 'lease_activation' : 'system',
        },
      },
      tx,
    );

    return {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      leaseId: lease.id,
      type: InvoiceType.DEPOSIT,
      totalAmount: invoice.totalAmount,
      issueDate: formatCalendarDate(today),
      dueDate: formatCalendarDate(invoice.dueDate),
    };
  }

  private async createRentInvoiceInTx(
    tx: Prisma.TransactionClient,
    lease: { id: string; tenantId: string },
    period: BillingPeriodSpec,
    settings: BillingSettings,
    today: Date,
    actorUserId: string | null,
  ): Promise<{ event: InvoiceIssuedEvent; balance: number } | null> {
    const existing = await tx.invoice.findFirst({
      where: {
        leaseId: lease.id,
        periodStart: period.periodStart,
        type: InvoiceType.RENT,
      },
      select: { id: true },
    });

    if (existing) {
      return null;
    }

    const invoiceNumber = await this.numberSequence.nextInvoiceNumber(
      tx,
      settings.invoiceNumberPrefix,
      today.getUTCFullYear(),
    );

    const created = await tx.invoice.create({
      data: {
        invoiceNumber,
        leaseId: lease.id,
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        issueDate: today,
        dueDate: period.dueDate,
        amount: period.amount,
        lateFeeAmount: 0,
        totalAmount: period.amount,
        paidAmount: 0,
        balance: period.amount,
        status: InvoiceStatus.ISSUED,
        type: InvoiceType.RENT,
        lines: {
          create: {
            description: period.description,
            amount: period.amount,
            type: period.isProrated ? InvoiceLineType.PRORATION : InvoiceLineType.RENT,
          },
        },
      },
    });

    const appliedCredit = await this.applyAvailableCredits(
      tx,
      lease.tenantId,
      created.id,
      created.balance,
      actorUserId,
    );

    let finalBalance = created.balance;
    let finalPaid = 0;
    let finalStatus: InvoiceStatus = InvoiceStatus.ISSUED;

    if (appliedCredit > 0) {
      finalPaid = appliedCredit;
      finalBalance = created.totalAmount - appliedCredit;
      finalStatus = recomputeInvoiceStatus({
        currentStatus: InvoiceStatus.ISSUED,
        totalAmount: created.totalAmount,
        paidAmount: finalPaid,
        dueDate: created.dueDate,
        gracePeriodDays: settings.gracePeriodDays,
        today,
      });

      await tx.invoice.update({
        where: { id: created.id },
        data: {
          paidAmount: finalPaid,
          balance: finalBalance,
          status: finalStatus,
        },
      });
    }

    await this.auditService.log(
      {
        userId: actorUserId,
        action: AuditAction.INVOICE_ISSUED,
        entity: 'Invoice',
        entityId: created.id,
        after: {
          invoiceNumber: created.invoiceNumber,
          leaseId: lease.id,
          type: InvoiceType.RENT,
          isProrated: period.isProrated,
          totalAmount: created.totalAmount,
          creditApplied: appliedCredit,
          status: finalStatus,
          triggeredBy: actorUserId ? 'manual' : 'system',
        },
      },
      tx,
    );

    return {
      event: {
        invoiceId: created.id,
        invoiceNumber: created.invoiceNumber,
        leaseId: lease.id,
        type: InvoiceType.RENT,
        totalAmount: created.totalAmount,
        issueDate: formatCalendarDate(today),
        dueDate: formatCalendarDate(created.dueDate),
      },
      balance: finalBalance,
    };
  }

  /**
   * Creates a one-off OTHER charge invoice (e.g., tenant-borne maintenance charge)
   * inside the caller's transaction. Returns the InvoiceIssuedEvent so the caller
   * emits it strictly AFTER the transaction commits.
   */
  async createOtherChargeInvoiceInTx(
    tx: Prisma.TransactionClient,
    params: {
      leaseId: string;
      tenantId: string;
      workOrderId: string;
      amount: number;
      description: string;
      dueDays: number;
      lineType?: InvoiceLineType;
      notes?: string;
      actorUserId: string | null;
      today?: Date;
    },
  ): Promise<{ event: InvoiceIssuedEvent; balance: number; invoiceNumber: string }> {
    const today = params.today
      ? parseCalendarDate(params.today)
      : getTodayCalendarDate(this.timezone);
    const settings = await this.billingSettingsService.getSettings();
    const dueDate = addDays(today, params.dueDays);

    const invoiceNumber = await this.numberSequence.nextInvoiceNumber(
      tx,
      settings.invoiceNumberPrefix,
      today.getUTCFullYear(),
    );

    const created = await tx.invoice.create({
      data: {
        invoiceNumber,
        leaseId: params.leaseId,
        workOrderId: params.workOrderId,
        periodStart: today,
        periodEnd: today,
        issueDate: today,
        dueDate,
        amount: params.amount,
        lateFeeAmount: 0,
        totalAmount: params.amount,
        paidAmount: 0,
        balance: params.amount,
        status: InvoiceStatus.ISSUED,
        type: InvoiceType.OTHER,
        notes: params.notes ?? null,
        lines: {
          create: {
            description: params.description,
            amount: params.amount,
            type: params.lineType ?? InvoiceLineType.MAINTENANCE_CHARGE,
          },
        },
      },
    });

    const appliedCredit = await this.applyAvailableCredits(
      tx,
      params.tenantId,
      created.id,
      created.balance,
      params.actorUserId,
    );

    let finalBalance = created.balance;
    let finalPaid = 0;
    let finalStatus: InvoiceStatus = InvoiceStatus.ISSUED;

    if (appliedCredit > 0) {
      finalPaid = appliedCredit;
      finalBalance = created.totalAmount - appliedCredit;
      finalStatus = recomputeInvoiceStatus({
        currentStatus: InvoiceStatus.ISSUED,
        totalAmount: created.totalAmount,
        paidAmount: finalPaid,
        dueDate: created.dueDate,
        gracePeriodDays: settings.gracePeriodDays,
        today,
      });

      await tx.invoice.update({
        where: { id: created.id },
        data: {
          paidAmount: finalPaid,
          balance: finalBalance,
          status: finalStatus,
        },
      });
    }

    await this.auditService.log(
      {
        userId: params.actorUserId,
        action: AuditAction.INVOICE_ISSUED,
        entity: 'Invoice',
        entityId: created.id,
        after: {
          invoiceNumber: created.invoiceNumber,
          leaseId: params.leaseId,
          workOrderId: params.workOrderId,
          type: InvoiceType.OTHER,
          totalAmount: created.totalAmount,
          creditApplied: appliedCredit,
          status: finalStatus,
          triggeredBy: 'maintenance_charge',
        },
      },
      tx,
    );

    return {
      event: {
        invoiceId: created.id,
        invoiceNumber: created.invoiceNumber,
        leaseId: params.leaseId,
        type: InvoiceType.OTHER,
        totalAmount: created.totalAmount,
        issueDate: formatCalendarDate(today),
        dueDate: formatCalendarDate(created.dueDate),
      },
      balance: finalBalance,
      invoiceNumber: created.invoiceNumber,
    };
  }

  private async applyAvailableCredits(
    tx: Prisma.TransactionClient,
    tenantId: string,
    invoiceId: string,
    invoiceBalance: number,
    actorUserId: string | null,
  ): Promise<number> {
    if (invoiceBalance <= 0) {
      return 0;
    }

    const credits = await tx.tenantCredit.findMany({
      where: {
        tenantId,
        revokedAt: null,
      },
      orderBy: { createdAt: 'asc' },
    });

    let remainingToApply = invoiceBalance;
    let totalApplied = 0;

    for (const credit of credits) {
      if (remainingToApply <= 0) break;
      const available = credit.amount - credit.usedAmount;
      if (available <= 0) continue;

      const applyNow = Math.min(available, remainingToApply);
      await tx.tenantCredit.update({
        where: { id: credit.id },
        data: { usedAmount: { increment: applyNow } },
      });

      await tx.tenantCreditApplication.create({
        data: {
          creditId: credit.id,
          invoiceId,
          amount: applyNow,
        },
      });

      await this.auditService.log(
        {
          userId: actorUserId,
          action: AuditAction.CREDIT_APPLIED,
          entity: 'TenantCredit',
          entityId: credit.id,
          after: { invoiceId, amountApplied: applyNow },
        },
        tx,
      );

      totalApplied += applyNow;
      remainingToApply -= applyNow;
    }

    return totalApplied;
  }
}
