import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import {
  BillingSettings,
  InvoiceLineType,
  InvoiceStatus,
  InvoiceType,
  LateFeeType,
  Role,
  UserStatus,
} from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import {
  addDays,
  formatCalendarDate,
  formatMoneyMinorUnits,
  getTodayCalendarDate,
  parseCalendarDate,
} from '../common/utils/date.util';
import { calculatePercentageBps } from '../common/utils/money.util';
import { AppConfig } from '../config/configuration';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { BillingSettingsService } from './billing-settings.service';
import { BillingEvent, LateFeeAppliedEvent } from './billing.events';

export interface LateFeeRunSummary {
  runDate: string;
  markedOverdue: number;
  lateFeesApplied: number;
  noticesSent: number;
}

export function computeLateFeeAmount(
  unpaidBalance: number,
  settings: Pick<BillingSettings, 'lateFeeType' | 'lateFeeValue' | 'lateFeeCap'>,
): number {
  if (unpaidBalance <= 0 || settings.lateFeeValue <= 0) {
    return 0;
  }

  let rawFee =
    settings.lateFeeType === LateFeeType.FLAT
      ? settings.lateFeeValue
      : calculatePercentageBps(unpaidBalance, settings.lateFeeValue);

  if (settings.lateFeeCap !== null && settings.lateFeeCap !== undefined) {
    rawFee = Math.min(rawFee, settings.lateFeeCap);
  }

  return Math.max(0, rawFee);
}

@Injectable()
export class LateFeeService {
  private readonly logger = new Logger(LateFeeService.name);
  private readonly timezone: string;
  private readonly locale: string;
  private readonly nodeEnv: string;
  private readonly enableManualJobs: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly billingSettingsService: BillingSettingsService,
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

  @Cron('0 3 * * *', {
    name: 'billing-daily-late-fees',
    timeZone: process.env.APP_TIMEZONE || 'UTC',
  })
  async handleDailyCron(): Promise<void> {
    if (this.nodeEnv === 'test') {
      return;
    }
    await this.runDaily();
  }

  async runManual(dateInput?: string): Promise<LateFeeRunSummary> {
    if (!this.enableManualJobs) {
      throw new ForbiddenException('Manual late-fee job triggering is disabled.');
    }
    return this.runDaily(dateInput);
  }

  /**
   * Idempotent daily overdue & late-fee processor.
   * Marks eligible unpaid invoices past dueDate + gracePeriodDays as OVERDUE,
   * applies a single late fee (respecting optional cap and deposit exemption),
   * and notifies tenant + active property managers exactly once.
   */
  async runDaily(todayInput?: string | Date): Promise<LateFeeRunSummary> {
    const today = todayInput ? parseCalendarDate(todayInput) : getTodayCalendarDate(this.timezone);
    const runDate = formatCalendarDate(today);
    const settings = await this.billingSettingsService.getSettings();
    const cutoffDueDate = addDays(today, -settings.gracePeriodDays);

    const candidates = await this.prisma.invoice.findMany({
      where: {
        status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID, InvoiceStatus.OVERDUE] },
        balance: { gt: 0 },
        dueDate: { lt: cutoffDueDate },
      },
      include: {
        lease: {
          include: {
            tenant: { include: { user: { select: { email: true } } } },
          },
        },
      },
    });

    const managers =
      candidates.length > 0
        ? await this.prisma.user.findMany({
            where: { role: Role.PROPERTY_MANAGER, status: UserStatus.ACTIVE },
            select: { email: true, staffProfile: { select: { name: true } } },
          })
        : [];

    let markedOverdue = 0;
    let lateFeesApplied = 0;
    let noticesSent = 0;

    for (const candidate of candidates) {
      if (settings.exemptDepositFromLateFee && candidate.type === InvoiceType.DEPOSIT) {
        continue;
      }

      const result = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${candidate.id} FOR UPDATE`;

        const invoice = await tx.invoice.findUnique({ where: { id: candidate.id } });
        if (!invoice || invoice.status === InvoiceStatus.VOID || invoice.balance <= 0) {
          return null;
        }

        const becameOverdue = invoice.status !== InvoiceStatus.OVERDUE;
        const canApplyFee = invoice.lateFeeAppliedAt === null && invoice.lateFeeWaivedAt === null;
        const feeAmount = canApplyFee ? computeLateFeeAmount(invoice.balance, settings) : 0;

        let nextTotal = invoice.totalAmount;
        let nextBalance = invoice.balance;
        let nextLateFee = invoice.lateFeeAmount;
        let feeApplied = false;
        let event: LateFeeAppliedEvent | null = null;
        const shouldSendNotice = invoice.overdueNoticeSentAt === null;

        if (feeAmount > 0) {
          nextLateFee += feeAmount;
          nextTotal += feeAmount;
          nextBalance += feeAmount;
          feeApplied = true;

          const feeLabel =
            settings.lateFeeType === LateFeeType.FLAT
              ? 'Late fee (flat)'
              : `Late fee (${(settings.lateFeeValue / 100).toFixed(2)}% of unpaid balance)`;

          await tx.invoiceLine.create({
            data: {
              invoiceId: invoice.id,
              description: feeLabel,
              amount: feeAmount,
              type: InvoiceLineType.LATE_FEE,
            },
          });

          await this.auditService.log(
            {
              userId: null,
              action: AuditAction.LATE_FEE_APPLIED,
              entity: 'Invoice',
              entityId: invoice.id,
              before: {
                status: invoice.status,
                lateFeeAmount: invoice.lateFeeAmount,
                totalAmount: invoice.totalAmount,
                balance: invoice.balance,
              },
              after: {
                status: InvoiceStatus.OVERDUE,
                lateFeeAmount: nextLateFee,
                totalAmount: nextTotal,
                balance: nextBalance,
                feeApplied: feeAmount,
                runDate,
                triggeredBy: 'system',
              },
            },
            tx,
          );

          event = {
            invoiceId: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            leaseId: invoice.leaseId,
            lateFeeAmount: feeAmount,
            newTotalAmount: nextTotal,
          };
        }

        if (becameOverdue || feeApplied || shouldSendNotice) {
          await tx.invoice.update({
            where: { id: invoice.id },
            data: {
              status: InvoiceStatus.OVERDUE,
              lateFeeAmount: nextLateFee,
              totalAmount: nextTotal,
              balance: nextBalance,
              lateFeeAppliedAt: feeApplied ? new Date() : invoice.lateFeeAppliedAt,
              overdueNoticeSentAt: shouldSendNotice ? new Date() : invoice.overdueNoticeSentAt,
            },
          });
        }

        return {
          becameOverdue,
          feeApplied,
          shouldSendNotice,
          lateFeeAmount: nextLateFee,
          balance: nextBalance,
          event,
        };
      });

      if (!result) {
        continue;
      }

      if (result.becameOverdue) markedOverdue += 1;
      if (result.feeApplied) lateFeesApplied += 1;
      if (result.event) {
        this.eventEmitter.emit(BillingEvent.LATE_FEE_APPLIED, result.event);
      }

      if (result.shouldSendNotice) {
        const dueDateStr = formatCalendarDate(candidate.dueDate);
        const lateFeeFormatted = formatMoneyMinorUnits(
          result.lateFeeAmount,
          candidate.lease.currency,
          this.locale,
        );
        const balanceFormatted = formatMoneyMinorUnits(
          result.balance,
          candidate.lease.currency,
          this.locale,
        );

        await this.mailService.sendOverdueNoticeEmail({
          to: candidate.lease.tenant.user.email,
          recipientName: candidate.lease.tenant.name,
          invoiceNumber: candidate.invoiceNumber,
          dueDate: dueDateStr,
          lateFeeFormatted,
          balanceFormatted,
        });

        for (const manager of managers) {
          await this.mailService.sendOverdueNoticeEmail({
            to: manager.email,
            recipientName: manager.staffProfile?.name ?? 'Property Manager',
            invoiceNumber: candidate.invoiceNumber,
            dueDate: dueDateStr,
            lateFeeFormatted,
            balanceFormatted,
          });
        }

        noticesSent += 1;
      }
    }

    this.logger.log(
      `Daily late-fee job (${runDate}, tz=${this.timezone}): markedOverdue=${markedOverdue}, lateFeesApplied=${lateFeesApplied}, noticesSent=${noticesSent}`,
    );

    return { runDate, markedOverdue, lateFeesApplied, noticesSent };
  }
}
