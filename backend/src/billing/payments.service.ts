import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DepositStatus, InvoiceStatus, InvoiceType, PaymentStatus } from '@prisma/client';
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
import { BillingEvent, PaymentRecordedEvent } from './billing.events';
import { INVOICE_SELECT, PAYMENT_SELECT } from './billing.select';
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
}
