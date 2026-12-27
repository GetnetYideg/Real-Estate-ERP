import { Injectable, Logger } from '@nestjs/common';
import {
  CostBorneBy,
  DepositStatus,
  InvoiceType,
  JournalSourceType,
  LateFeeOwnership,
  Prisma,
} from '@prisma/client';
import { formatCalendarDate, parseCalendarDate } from '../common/utils/date.util';
import { PrismaService } from '../prisma/prisma.service';
import { AccountingSettingsService } from './accounting-settings.service';
import { AccountCode } from './accounts.constants';
import { AccountsService } from './accounts.service';
import { LedgerService } from './ledger.service';

@Injectable()
export class PostingService {
  private readonly logger = new Logger(PostingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly accountsService: AccountsService,
    private readonly ledgerService: LedgerService,
    private readonly accountingSettingsService: AccountingSettingsService,
  ) {}

  async postInvoiceIssued(invoiceId: string, tx?: Prisma.TransactionClient): Promise<boolean> {
    const client = tx ?? this.prisma;
    const invoice = await client.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        lease: {
          include: {
            unit: { include: { property: { select: { id: true, ownerId: true } } } },
          },
        },
      },
    });
    if (!invoice || invoice.amount <= 0) return false;

    const propertyId = invoice.lease.unit.property.id;
    const ownerId = invoice.lease.unit.property.ownerId;
    const tenantId = invoice.lease.tenantId;

    const [ar, creditAcc] = await Promise.all([
      this.accountsService.findByCode(AccountCode.ACCOUNTS_RECEIVABLE, client),
      this.accountsService.findByCode(
        invoice.type === InvoiceType.DEPOSIT
          ? AccountCode.SECURITY_DEPOSITS_HELD
          : invoice.type === InvoiceType.OTHER
            ? AccountCode.MAINTENANCE_RECOVERY
            : AccountCode.OWNER_FUNDS_PAYABLE,
        client,
      ),
    ]);

    const res = await this.ledgerService.postIdempotent(
      {
        entryDate: invoice.issueDate,
        description: `Invoice ${invoice.invoiceNumber} issued (${invoice.type})`,
        sourceType: JournalSourceType.INVOICE,
        sourceId: invoice.id,
        propertyId,
        ownerId,
        lines: [
          { accountId: ar.id, debit: invoice.amount, credit: 0, propertyId, ownerId, tenantId },
          {
            accountId: creditAcc.id,
            debit: 0,
            credit: invoice.amount,
            propertyId,
            ownerId,
            tenantId,
          },
        ],
      },
      tx,
    );

    return res.created;
  }

  async postInvoiceVoided(
    invoiceId: string,
    reason: string,
    date?: Date | string,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const client = tx ?? this.prisma;
    const existingVoid = await client.journalEntry.findUnique({
      where: {
        sourceType_sourceId: {
          sourceType: JournalSourceType.INVOICE_VOID,
          sourceId: invoiceId,
        },
      },
      select: { id: true },
    });
    if (existingVoid) return false;

    const original = await client.journalEntry.findUnique({
      where: {
        sourceType_sourceId: {
          sourceType: JournalSourceType.INVOICE,
          sourceId: invoiceId,
        },
      },
      select: { id: true, status: true },
    });
    if (!original || original.status === 'REVERSED') return false;

    const invoice = await client.invoice.findUnique({
      where: { id: invoiceId },
      select: { voidedAt: true },
    });
    const entryDate = date
      ? parseCalendarDate(date)
      : invoice?.voidedAt
        ? parseCalendarDate(invoice.voidedAt)
        : new Date();

    await this.ledgerService.reverseEntry(
      original.id,
      reason,
      entryDate,
      null,
      { sourceType: JournalSourceType.INVOICE_VOID, sourceId: invoiceId },
      tx,
    );
    return true;
  }

  async postPaymentRecorded(paymentId: string, tx?: Prisma.TransactionClient): Promise<boolean> {
    const client = tx ?? this.prisma;
    const payment = await client.payment.findUnique({
      where: { id: paymentId },
      include: {
        invoice: {
          include: {
            lease: {
              include: {
                unit: { include: { property: { select: { id: true, ownerId: true } } } },
              },
            },
          },
        },
        sourceCredits: { select: { amount: true } },
      },
    });
    if (!payment || payment.amount <= 0) return false;

    const propertyId = payment.invoice.lease.unit.property.id;
    const ownerId = payment.invoice.lease.unit.property.ownerId;
    const tenantId = payment.tenantId;

    const creditCreated = payment.sourceCredits.reduce((s, c) => s + c.amount, 0);
    const appliedToInvoice = payment.amount - creditCreated;

    const [cash, ar, tenantCredits] = await Promise.all([
      this.accountsService.findByCode(AccountCode.CASH_BANK, client),
      this.accountsService.findByCode(AccountCode.ACCOUNTS_RECEIVABLE, client),
      this.accountsService.findByCode(AccountCode.TENANT_CREDITS, client),
    ]);

    const lines = [
      { accountId: cash.id, debit: payment.amount, credit: 0, propertyId, ownerId, tenantId },
    ];
    if (appliedToInvoice > 0) {
      lines.push({
        accountId: ar.id,
        debit: 0,
        credit: appliedToInvoice,
        propertyId,
        ownerId,
        tenantId,
      });
    }
    if (creditCreated > 0) {
      lines.push({
        accountId: tenantCredits.id,
        debit: 0,
        credit: creditCreated,
        propertyId,
        ownerId,
        tenantId,
      });
    }

    const res = await this.ledgerService.postIdempotent(
      {
        entryDate: payment.paidAt,
        description: `Payment ${payment.receiptNumber} (${payment.method})`,
        sourceType: JournalSourceType.PAYMENT,
        sourceId: payment.id,
        propertyId,
        ownerId,
        lines,
      },
      tx,
    );

    return res.created;
  }

  async postPaymentReversed(
    paymentId: string,
    reason: string,
    date?: Date | string,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const client = tx ?? this.prisma;
    const existingRev = await client.journalEntry.findUnique({
      where: {
        sourceType_sourceId: {
          sourceType: JournalSourceType.PAYMENT_REVERSAL,
          sourceId: paymentId,
        },
      },
      select: { id: true },
    });
    if (existingRev) return false;

    const original = await client.journalEntry.findUnique({
      where: {
        sourceType_sourceId: {
          sourceType: JournalSourceType.PAYMENT,
          sourceId: paymentId,
        },
      },
      select: { id: true, status: true },
    });
    if (!original || original.status === 'REVERSED') return false;

    const payment = await client.payment.findUnique({
      where: { id: paymentId },
      select: { reversedAt: true },
    });
    const entryDate = date
      ? parseCalendarDate(date)
      : payment?.reversedAt
        ? parseCalendarDate(payment.reversedAt)
        : new Date();

    await this.ledgerService.reverseEntry(
      original.id,
      reason,
      entryDate,
      null,
      { sourceType: JournalSourceType.PAYMENT_REVERSAL, sourceId: paymentId },
      tx,
    );
    return true;
  }

  async postCreditApplication(
    creditApplicationId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const client = tx ?? this.prisma;
    const app = await client.tenantCreditApplication.findUnique({
      where: { id: creditApplicationId },
      include: {
        invoice: {
          include: {
            lease: {
              include: {
                unit: { include: { property: { select: { id: true, ownerId: true } } } },
              },
            },
          },
        },
      },
    });
    if (!app || app.amount <= 0) return false;

    const propertyId = app.invoice.lease.unit.property.id;
    const ownerId = app.invoice.lease.unit.property.ownerId;
    const tenantId = app.invoice.lease.tenantId;

    const [tenantCredits, ar] = await Promise.all([
      this.accountsService.findByCode(AccountCode.TENANT_CREDITS, client),
      this.accountsService.findByCode(AccountCode.ACCOUNTS_RECEIVABLE, client),
    ]);

    const res = await this.ledgerService.postIdempotent(
      {
        entryDate: app.createdAt,
        description: `Tenant credit applied to ${app.invoice.invoiceNumber}`,
        sourceType: JournalSourceType.CREDIT_APPLICATION,
        sourceId: app.id,
        propertyId,
        ownerId,
        lines: [
          {
            accountId: tenantCredits.id,
            debit: app.amount,
            credit: 0,
            propertyId,
            ownerId,
            tenantId,
          },
          { accountId: ar.id, debit: 0, credit: app.amount, propertyId, ownerId, tenantId },
        ],
      },
      tx,
    );

    return res.created;
  }

  async postLateFeeApplied(invoiceId: string, tx?: Prisma.TransactionClient): Promise<boolean> {
    const client = tx ?? this.prisma;
    const invoice = await client.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        lease: {
          include: {
            unit: { include: { property: { select: { id: true, ownerId: true } } } },
          },
        },
        lines: { where: { type: 'LATE_FEE' } },
      },
    });
    if (!invoice) return false;

    const lateFeeAmount =
      invoice.lateFeeAmount > 0
        ? invoice.lateFeeAmount
        : invoice.lines.reduce((s, l) => s + l.amount, 0);
    if (lateFeeAmount <= 0) return false;

    const settings = await this.accountingSettingsService.getSettings(client);
    const propertyId = invoice.lease.unit.property.id;
    const ownerId = invoice.lease.unit.property.ownerId;
    const tenantId = invoice.lease.tenantId;

    const [ar, creditAcc] = await Promise.all([
      this.accountsService.findByCode(AccountCode.ACCOUNTS_RECEIVABLE, client),
      this.accountsService.findByCode(
        settings.lateFeeOwnership === LateFeeOwnership.OWNER
          ? AccountCode.OWNER_FUNDS_PAYABLE
          : AccountCode.LATE_FEE_INCOME,
        client,
      ),
    ]);

    const entryDate = invoice.lateFeeAppliedAt
      ? parseCalendarDate(invoice.lateFeeAppliedAt)
      : invoice.dueDate;

    const res = await this.ledgerService.postIdempotent(
      {
        entryDate,
        description: `Late fee applied to ${invoice.invoiceNumber}`,
        sourceType: JournalSourceType.LATE_FEE,
        sourceId: invoice.id,
        propertyId,
        ownerId,
        lines: [
          { accountId: ar.id, debit: lateFeeAmount, credit: 0, propertyId, ownerId, tenantId },
          {
            accountId: creditAcc.id,
            debit: 0,
            credit: lateFeeAmount,
            propertyId,
            ownerId,
            tenantId,
          },
        ],
      },
      tx,
    );

    return res.created;
  }

  async postLateFeeWaived(
    invoiceId: string,
    reason: string,
    date?: Date | string,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const client = tx ?? this.prisma;
    const existingWaiver = await client.journalEntry.findUnique({
      where: {
        sourceType_sourceId: {
          sourceType: JournalSourceType.LATE_FEE_WAIVER,
          sourceId: invoiceId,
        },
      },
      select: { id: true },
    });
    if (existingWaiver) return false;

    const original = await client.journalEntry.findUnique({
      where: {
        sourceType_sourceId: {
          sourceType: JournalSourceType.LATE_FEE,
          sourceId: invoiceId,
        },
      },
      select: { id: true, status: true },
    });
    if (!original || original.status === 'REVERSED') return false;

    const invoice = await client.invoice.findUnique({
      where: { id: invoiceId },
      select: { lateFeeWaivedAt: true },
    });
    const entryDate = date
      ? parseCalendarDate(date)
      : invoice?.lateFeeWaivedAt
        ? parseCalendarDate(invoice.lateFeeWaivedAt)
        : new Date();

    await this.ledgerService.reverseEntry(
      original.id,
      reason,
      entryDate,
      null,
      { sourceType: JournalSourceType.LATE_FEE_WAIVER, sourceId: invoiceId },
      tx,
    );
    return true;
  }

  async postExpenseRecorded(expenseId: string, tx?: Prisma.TransactionClient): Promise<boolean> {
    const client = tx ?? this.prisma;
    const expense = await client.expense.findUnique({
      where: { id: expenseId },
      include: { property: { select: { id: true, ownerId: true } } },
    });
    if (!expense || expense.amount <= 0) return false;

    const propertyId = expense.propertyId;
    const ownerId = expense.property.ownerId;

    const [debitAcc, cash] = await Promise.all([
      this.accountsService.findByCode(
        expense.costBorneBy === CostBorneBy.OWNER
          ? AccountCode.OWNER_FUNDS_PAYABLE
          : AccountCode.MAINTENANCE_EXPENSE,
        client,
      ),
      this.accountsService.findByCode(AccountCode.CASH_BANK, client),
    ]);

    const res = await this.ledgerService.postIdempotent(
      {
        entryDate: expense.expenseDate,
        description: `Expense (${expense.costBorneBy}): ${expense.description}`,
        sourceType: JournalSourceType.EXPENSE,
        sourceId: expense.id,
        propertyId,
        ownerId,
        lines: [
          { accountId: debitAcc.id, debit: expense.amount, credit: 0, propertyId, ownerId },
          { accountId: cash.id, debit: 0, credit: expense.amount, propertyId, ownerId },
        ],
      },
      tx,
    );

    return res.created;
  }

  async postExpenseReversed(
    expenseId: string,
    reason: string,
    date?: Date | string,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const client = tx ?? this.prisma;
    const existingRev = await client.journalEntry.findUnique({
      where: {
        sourceType_sourceId: {
          sourceType: JournalSourceType.EXPENSE_REVERSAL,
          sourceId: expenseId,
        },
      },
      select: { id: true },
    });
    if (existingRev) return false;

    const original = await client.journalEntry.findUnique({
      where: {
        sourceType_sourceId: {
          sourceType: JournalSourceType.EXPENSE,
          sourceId: expenseId,
        },
      },
      select: { id: true, status: true },
    });
    if (!original || original.status === 'REVERSED') return false;

    const expense = await client.expense.findUnique({
      where: { id: expenseId },
      select: { reversedAt: true },
    });
    const entryDate = date
      ? parseCalendarDate(date)
      : expense?.reversedAt
        ? parseCalendarDate(expense.reversedAt)
        : new Date();

    await this.ledgerService.reverseEntry(
      original.id,
      reason,
      entryDate,
      null,
      { sourceType: JournalSourceType.EXPENSE_REVERSAL, sourceId: expenseId },
      tx,
    );
    return true;
  }

  async postDepositSettlement(depositId: string, tx?: Prisma.TransactionClient): Promise<boolean> {
    const client = tx ?? this.prisma;
    const deposit = await client.deposit.findUnique({
      where: { id: depositId },
      include: {
        lease: {
          include: {
            unit: { include: { property: { select: { id: true, ownerId: true } } } },
          },
        },
      },
    });
    if (
      !deposit ||
      (deposit.status !== DepositStatus.REFUNDED &&
        deposit.status !== DepositStatus.PARTIALLY_REFUNDED &&
        deposit.status !== DepositStatus.FORFEITED)
    ) {
      return false;
    }

    const total = deposit.refundedAmount + deposit.deductedAmount;
    if (total <= 0) return false;

    const propertyId = deposit.lease.unit.property.id;
    const ownerId = deposit.lease.unit.property.ownerId;
    const tenantId = deposit.lease.tenantId;

    const [depositsHeld, cash, ownerPayable] = await Promise.all([
      this.accountsService.findByCode(AccountCode.SECURITY_DEPOSITS_HELD, client),
      this.accountsService.findByCode(AccountCode.CASH_BANK, client),
      this.accountsService.findByCode(AccountCode.OWNER_FUNDS_PAYABLE, client),
    ]);

    const lines = [
      { accountId: depositsHeld.id, debit: total, credit: 0, propertyId, ownerId, tenantId },
    ];
    if (deposit.refundedAmount > 0) {
      lines.push({
        accountId: cash.id,
        debit: 0,
        credit: deposit.refundedAmount,
        propertyId,
        ownerId,
        tenantId,
      });
    }
    if (deposit.deductedAmount > 0) {
      lines.push({
        accountId: ownerPayable.id,
        debit: 0,
        credit: deposit.deductedAmount,
        propertyId,
        ownerId,
        tenantId,
      });
    }

    const entryDate = deposit.settledAt
      ? parseCalendarDate(deposit.settledAt)
      : (deposit.lease.terminatedAt ?? new Date());

    const res = await this.ledgerService.postIdempotent(
      {
        entryDate: formatCalendarDate(entryDate),
        description: `Security deposit settlement (${deposit.status})`,
        sourceType: JournalSourceType.DEPOSIT_SETTLEMENT,
        sourceId: deposit.id,
        propertyId,
        ownerId,
        lines,
      },
      tx,
    );

    return res.created;
  }

  logSubscriberError(eventName: string, id: string, error: unknown): void {
    const message = error instanceof Error ? error.message : 'Unknown posting error';
    this.logger.error(`Failed to auto-post ${eventName} for ${id}: ${message}`);
  }
}
