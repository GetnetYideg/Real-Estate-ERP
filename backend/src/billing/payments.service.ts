import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  DepositStatus,
  InvoiceLineType,
  InvoiceStatus,
  InvoiceType,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser, RequestMeta } from '../common';
import {
  formatCalendarDate,
  formatMoneyMinorUnits,
  getTodayCalendarDate,
  parseCalendarDate,
} from '../common/utils/date.util';
import { AppConfig } from '../config/configuration';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { BillingSettingsService } from './billing-settings.service';
import {
  BillingEvent,
  InvoiceVoidedEvent,
  PaymentRecordedEvent,
  PaymentReversedEvent,
} from './billing.events';
import { INVOICE_SELECT, InvoiceView, PAYMENT_SELECT, PaymentView } from './billing.select';
import { RecordPaymentDto } from './dto/record-payment.dto';
import { PaymentRecorder, RecordPaymentResult } from './interfaces/payment-recorder.interface';
import { assertInvoiceTransition, recomputeInvoiceStatus } from './invoice-transitions';
import { NumberSequenceService } from './number-sequence.service';

@Injectable()
export class PaymentsService implements PaymentRecorder {
  private readonly timezone: string;
  private readonly locale: string;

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
  }

  async recordPayment(
    invoiceId: string,
    dto: RecordPaymentDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
    referenceNow?: Date,
  ): Promise<RecordPaymentResult> {
    const paidAt = parseCalendarDate(dto.paidAt);
    const today = getTodayCalendarDate(this.timezone, referenceNow);

    if (paidAt.getTime() > today.getTime()) {
      throw new BadRequestException('paidAt cannot be in the future.');
    }

    const txOutcome = await this.prisma.$transaction(async (tx) => {
      // Lock the invoice row to prevent concurrent payments from overpaying it.
      await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${invoiceId} FOR UPDATE`;

      const invoice = await tx.invoice.findUnique({
        where: { id: invoiceId },
        include: { lease: { select: { id: true, tenantId: true, currency: true } } },
      });
      if (!invoice) {
        throw new NotFoundException('Invoice not found.');
      }

      if (invoice.status === InvoiceStatus.VOID) {
        throw new ConflictException('Cannot record payment on a VOID invoice.');
      }
      if (invoice.status === InvoiceStatus.PAID || invoice.balance <= 0) {
        throw new ConflictException('Invoice is already PAID.');
      }

      const settings = await this.billingSettingsService.getSettings(tx);
      if (dto.amount > invoice.balance && !settings.overpaymentAsCredit) {
        throw new BadRequestException(
          `Payment amount (${dto.amount}) exceeds invoice balance (${invoice.balance}).`,
        );
      }

      const appliedToInvoice = Math.min(dto.amount, invoice.balance);
      const excessAmount = dto.amount - appliedToInvoice;

      const receiptNumber = await this.numberSequence.nextReceiptNumber(
        tx,
        settings.receiptNumberPrefix,
        paidAt.getUTCFullYear(),
      );

      const payment = await tx.payment.create({
        data: {
          invoiceId: invoice.id,
          tenantId: invoice.lease.tenantId,
          amount: dto.amount,
          method: dto.method,
          reference: dto.reference ?? null,
          paidAt,
          receiptNumber,
          recordedById: requester.id,
          status: PaymentStatus.COMPLETED,
        },
        select: PAYMENT_SELECT,
      });

      const nextPaidAmount = invoice.paidAmount + appliedToInvoice;
      const nextBalance = invoice.totalAmount - nextPaidAmount;
      const nextStatus = recomputeInvoiceStatus({
        currentStatus: invoice.status,
        totalAmount: invoice.totalAmount,
        paidAmount: nextPaidAmount,
        dueDate: invoice.dueDate,
        gracePeriodDays: settings.gracePeriodDays,
        today,
      });

      assertInvoiceTransition(invoice.status, nextStatus);

      const updatedInvoice = await tx.invoice.update({
        where: { id: invoice.id },
        data: {
          paidAmount: nextPaidAmount,
          balance: nextBalance,
          status: nextStatus,
        },
        select: INVOICE_SELECT,
      });

      // Link deposit invoice settlement directly to Phase 3 Deposit status.
      if (invoice.type === InvoiceType.DEPOSIT && nextStatus === InvoiceStatus.PAID) {
        const deposit = await tx.deposit.findUnique({ where: { leaseId: invoice.leaseId } });
        if (deposit && deposit.status === DepositStatus.PENDING) {
          await tx.deposit.update({
            where: { id: deposit.id },
            data: { status: DepositStatus.HELD, paidAt: new Date() },
          });
          await this.auditService.log(
            {
              userId: requester.id,
              action: AuditAction.DEPOSIT_PAID,
              entity: 'Deposit',
              entityId: deposit.id,
              before: { status: DepositStatus.PENDING },
              after: { status: DepositStatus.HELD, invoiceId: invoice.id, paymentId: payment.id },
              ipAddress: meta.ipAddress,
              userAgent: meta.userAgent,
            },
            tx,
          );
        }
      }

      if (excessAmount > 0) {
        const credit = await tx.tenantCredit.create({
          data: {
            tenantId: invoice.lease.tenantId,
            amount: excessAmount,
            sourcePaymentId: payment.id,
            usedAmount: 0,
          },
        });
        await this.auditService.log(
          {
            userId: requester.id,
            action: AuditAction.CREDIT_CREATED,
            entity: 'TenantCredit',
            entityId: credit.id,
            after: {
              tenantId: invoice.lease.tenantId,
              amount: excessAmount,
              sourcePaymentId: payment.id,
            },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx,
        );
      }

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.PAYMENT_RECORDED,
          entity: 'Payment',
          entityId: payment.id,
          after: {
            receiptNumber: payment.receiptNumber,
            invoiceId: invoice.id,
            amount: payment.amount,
            appliedToInvoice,
            creditCreated: excessAmount,
            method: payment.method,
            invoiceStatus: nextStatus,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      const event: PaymentRecordedEvent = {
        paymentId: payment.id,
        receiptNumber: payment.receiptNumber,
        invoiceId: invoice.id,
        leaseId: invoice.lease.id,
        tenantId: invoice.lease.tenantId,
        amount: payment.amount,
        appliedToInvoice,
        creditCreated: excessAmount,
        method: payment.method,
        paidAt: formatCalendarDate(paidAt),
      };

      return { payment, invoice: updatedInvoice, creditCreated: excessAmount, event };
    });

    // Emit domain event & send receipt strictly AFTER transaction commits.
    this.eventEmitter.emit(BillingEvent.PAYMENT_RECORDED, txOutcome.event);

    await this.mailService.sendPaymentReceiptEmail({
      to: txOutcome.payment.tenant.user.email,
      tenantName: txOutcome.payment.tenant.name,
      receiptNumber: txOutcome.payment.receiptNumber,
      invoiceNumber: txOutcome.invoice.invoiceNumber,
      amountFormatted: formatMoneyMinorUnits(
        txOutcome.payment.amount,
        txOutcome.invoice.lease.currency,
        this.locale,
      ),
      remainingBalanceFormatted: formatMoneyMinorUnits(
        txOutcome.invoice.balance,
        txOutcome.invoice.lease.currency,
        this.locale,
      ),
      paidAt: formatCalendarDate(paidAt),
    });

    return {
      payment: txOutcome.payment,
      invoice: txOutcome.invoice,
      creditCreated: txOutcome.creditCreated,
    };
  }

  async reversePayment(
    paymentId: string,
    reason: string,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
    referenceNow?: Date,
  ): Promise<{ payment: PaymentView; invoice: InvoiceView; creditsClawedBack: number }> {
    const preview = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: { id: true, invoiceId: true },
    });
    if (!preview) {
      throw new NotFoundException('Payment not found.');
    }

    const today = getTodayCalendarDate(this.timezone, referenceNow);

    const txOutcome = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${preview.invoiceId} FOR UPDATE`;

      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        include: {
          invoice: {
            include: { lease: { select: { id: true, tenantId: true } } },
          },
        },
      });
      if (!payment) {
        throw new NotFoundException('Payment not found.');
      }

      if (payment.status === PaymentStatus.REVERSED) {
        throw new ConflictException('Payment has already been reversed.');
      }

      const settings = await this.billingSettingsService.getSettings(tx);
      const now = new Date();

      const updatedPayment = await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: PaymentStatus.REVERSED,
          reversedAt: now,
          reversalReason: reason,
        },
        select: PAYMENT_SELECT,
      });

      // Reverse any TenantCredit created by this payment and claw back its applications atomically.
      const sourceCredits = await tx.tenantCredit.findMany({
        where: { sourcePaymentId: payment.id, revokedAt: null },
        include: {
          applications: { where: { reversedAt: null } },
        },
      });

      let creditsClawedBack = 0;
      const affectedOtherInvoiceIds = new Set<string>();

      for (const credit of sourceCredits) {
        for (const app of credit.applications) {
          await tx.tenantCreditApplication.update({
            where: { id: app.id },
            data: { reversedAt: now },
          });
          creditsClawedBack += app.amount;
          affectedOtherInvoiceIds.add(app.invoiceId);
        }

        await tx.tenantCredit.update({
          where: { id: credit.id },
          data: { revokedAt: now },
        });

        await this.auditService.log(
          {
            userId: requester.id,
            action: AuditAction.CREDIT_REVERSED,
            entity: 'TenantCredit',
            entityId: credit.id,
            after: {
              sourcePaymentId: payment.id,
              clawedBackAmount: creditsClawedBack,
              reason,
            },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx,
        );
      }

      // Recompute affected invoices from authoritative completed payments + active credit apps.
      affectedOtherInvoiceIds.add(payment.invoiceId);
      let primaryInvoiceView: InvoiceView | null = null;

      for (const invId of affectedOtherInvoiceIds) {
        if (invId !== payment.invoiceId) {
          await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${invId} FOR UPDATE`;
        }
        const recomputed = await this.recomputeInvoiceBalancesInTx(
          tx,
          invId,
          settings.gracePeriodDays,
          today,
        );
        if (invId === payment.invoiceId) {
          primaryInvoiceView = recomputed;
        }
      }

      // If deposit invoice is no longer PAID, revert an unsettled HELD deposit back to PENDING.
      if (
        payment.invoice.type === InvoiceType.DEPOSIT &&
        primaryInvoiceView &&
        primaryInvoiceView.status !== InvoiceStatus.PAID
      ) {
        const deposit = await tx.deposit.findUnique({
          where: { leaseId: payment.invoice.leaseId },
        });
        if (deposit && deposit.status === DepositStatus.HELD && deposit.settledAt === null) {
          await tx.deposit.update({
            where: { id: deposit.id },
            data: { status: DepositStatus.PENDING, paidAt: null },
          });
        }
      }

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.PAYMENT_REVERSED,
          entity: 'Payment',
          entityId: payment.id,
          before: { status: PaymentStatus.COMPLETED },
          after: {
            status: PaymentStatus.REVERSED,
            receiptNumber: payment.receiptNumber,
            invoiceId: payment.invoiceId,
            reason,
            creditsClawedBack,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      const event: PaymentReversedEvent = {
        paymentId: payment.id,
        receiptNumber: payment.receiptNumber,
        invoiceId: payment.invoiceId,
        leaseId: payment.invoice.lease.id,
        tenantId: payment.tenantId,
        amount: payment.amount,
        reason,
      };

      return {
        payment: updatedPayment,
        invoice: primaryInvoiceView!,
        creditsClawedBack,
        event,
      };
    });

    this.eventEmitter.emit(BillingEvent.PAYMENT_REVERSED, txOutcome.event);

    return {
      payment: txOutcome.payment,
      invoice: txOutcome.invoice,
      creditsClawedBack: txOutcome.creditsClawedBack,
    };
  }

  async voidInvoice(
    invoiceId: string,
    reason: string,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<InvoiceView> {
    const txOutcome = await this.prisma.$transaction((tx) =>
      this.voidInvoiceInTx(tx, invoiceId, reason, requester.id, meta),
    );

    this.eventEmitter.emit(BillingEvent.INVOICE_VOIDED, txOutcome.event);
    return txOutcome.invoice;
  }

  /**
   * Reusable transactional void helper (also used by Phase 5 Maintenance when reversing
   * unpaid tenant-borne maintenance charges). Returns the InvoiceVoidedEvent so callers
   * emit strictly AFTER the outer transaction commits.
   */
  async voidInvoiceInTx(
    tx: Prisma.TransactionClient,
    invoiceId: string,
    reason: string,
    actorUserId: string | null,
    meta: RequestMeta = {},
  ): Promise<{ invoice: InvoiceView; event: InvoiceVoidedEvent }> {
    await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${invoiceId} FOR UPDATE`;

    const invoice = await tx.invoice.findUnique({ where: { id: invoiceId } });
    if (!invoice) {
      throw new NotFoundException('Invoice not found.');
    }

    assertInvoiceTransition(invoice.status, InvoiceStatus.VOID);

    const completedPayments = await tx.payment.count({
      where: { invoiceId: invoice.id, status: PaymentStatus.COMPLETED },
    });
    if (completedPayments > 0) {
      throw new ConflictException(
        'Cannot void an invoice that has completed payments. Reverse payments first.',
      );
    }

    const activeCredits = await tx.tenantCreditApplication.count({
      where: { invoiceId: invoice.id, reversedAt: null },
    });
    if (activeCredits > 0) {
      throw new ConflictException('Cannot void an invoice with applied tenant credits.');
    }

    const updated = await tx.invoice.update({
      where: { id: invoice.id },
      data: {
        status: InvoiceStatus.VOID,
        balance: 0,
        voidedAt: new Date(),
        voidReason: reason,
      },
      select: INVOICE_SELECT,
    });

    await this.auditService.log(
      {
        userId: actorUserId,
        action: AuditAction.INVOICE_VOIDED,
        entity: 'Invoice',
        entityId: invoice.id,
        before: { status: invoice.status, balance: invoice.balance },
        after: { status: InvoiceStatus.VOID, balance: 0, reason },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      },
      tx,
    );

    const event: InvoiceVoidedEvent = {
      invoiceId: updated.id,
      invoiceNumber: updated.invoiceNumber,
      leaseId: updated.leaseId,
      type: updated.type,
      amount: updated.totalAmount,
      reason,
    };

    return { invoice: updated, event };
  }

  async waiveLateFee(
    invoiceId: string,
    reason: string,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
    referenceNow?: Date,
  ): Promise<{ invoice: InvoiceView; creditCreated: number }> {
    const today = getTodayCalendarDate(this.timezone, referenceNow);

    const outcome = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${invoiceId} FOR UPDATE`;

      const invoice = await tx.invoice.findUnique({
        where: { id: invoiceId },
        include: { lease: { select: { tenantId: true } } },
      });
      if (!invoice) {
        throw new NotFoundException('Invoice not found.');
      }

      if (invoice.status === InvoiceStatus.VOID) {
        throw new ConflictException('Cannot waive late fee on a VOID invoice.');
      }

      if (invoice.lateFeeAmount <= 0) {
        throw new BadRequestException('This invoice does not have a late fee to waive.');
      }

      const settings = await this.billingSettingsService.getSettings(tx);
      const waivedAmount = invoice.lateFeeAmount;

      await tx.invoiceLine.deleteMany({
        where: { invoiceId: invoice.id, type: InvoiceLineType.LATE_FEE },
      });

      const nextTotalAmount = invoice.amount;
      let creditCreated = 0;
      const nextPaidAmount = Math.min(invoice.paidAmount, nextTotalAmount);
      if (invoice.paidAmount > nextTotalAmount) {
        creditCreated = invoice.paidAmount - nextTotalAmount;
        await tx.tenantCredit.create({
          data: {
            tenantId: invoice.lease.tenantId,
            amount: creditCreated,
            usedAmount: 0,
          },
        });
      }

      const nextBalance = nextTotalAmount - nextPaidAmount;
      const nextStatus = recomputeInvoiceStatus({
        currentStatus: invoice.status,
        totalAmount: nextTotalAmount,
        paidAmount: nextPaidAmount,
        dueDate: invoice.dueDate,
        gracePeriodDays: settings.gracePeriodDays,
        today,
      });

      const updated = await tx.invoice.update({
        where: { id: invoice.id },
        data: {
          lateFeeAmount: 0,
          totalAmount: nextTotalAmount,
          paidAmount: nextPaidAmount,
          balance: nextBalance,
          status: nextStatus,
          lateFeeWaivedAt: new Date(),
          lateFeeWaiveReason: reason,
        },
        select: INVOICE_SELECT,
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.LATE_FEE_WAIVED,
          entity: 'Invoice',
          entityId: invoice.id,
          before: {
            lateFeeAmount: waivedAmount,
            totalAmount: invoice.totalAmount,
            balance: invoice.balance,
            status: invoice.status,
          },
          after: {
            lateFeeAmount: 0,
            totalAmount: nextTotalAmount,
            balance: nextBalance,
            status: nextStatus,
            creditCreated,
            reason,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return {
        invoice: updated,
        creditCreated,
        waivedAmount,
      };
    });

    this.eventEmitter.emit(BillingEvent.LATE_FEE_WAIVED, {
      invoiceId: outcome.invoice.id,
      invoiceNumber: outcome.invoice.invoiceNumber,
      leaseId: outcome.invoice.leaseId,
      waivedAmount: outcome.waivedAmount,
      reason,
    });

    return {
      invoice: outcome.invoice,
      creditCreated: outcome.creditCreated,
    };
  }

  private async recomputeInvoiceBalancesInTx(
    tx: Prisma.TransactionClient,
    invoiceId: string,
    gracePeriodDays: number,
    today: Date,
  ): Promise<InvoiceView> {
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    const [completedPayments, creditApps] = await Promise.all([
      tx.payment.aggregate({
        where: { invoiceId, status: PaymentStatus.COMPLETED },
        _sum: { amount: true },
      }),
      tx.tenantCreditApplication.aggregate({
        where: { invoiceId, reversedAt: null },
        _sum: { amount: true },
      }),
    ]);

    const rawPaid = (completedPayments._sum.amount ?? 0) + (creditApps._sum.amount ?? 0);
    const paidAmount = Math.min(rawPaid, invoice.totalAmount);
    const balance = invoice.totalAmount - paidAmount;
    const status = recomputeInvoiceStatus({
      currentStatus: invoice.status,
      totalAmount: invoice.totalAmount,
      paidAmount,
      dueDate: invoice.dueDate,
      gracePeriodDays,
      today,
    });

    return tx.invoice.update({
      where: { id: invoiceId },
      data: { paidAmount, balance, status },
      select: INVOICE_SELECT,
    });
  }
}
