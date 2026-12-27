import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import {
  DepositStatus,
  ExpenseStatus,
  InvoiceStatus,
  JournalSourceType,
  NormalBalance,
  OwnerStatementStatus,
  PaymentStatus,
} from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import {
  formatCalendarDate,
  getTodayCalendarDate,
  parseCalendarDate,
} from '../common/utils/date.util';
import { AppConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { AccountCode } from './accounts.constants';
import { AccountsService } from './accounts.service';
import { PostingService } from './posting.service';

export interface ReconciliationReport {
  runDate: string;
  mode: 'check' | 'fix';
  isBalanced: boolean;
  totalDebits: number;
  totalCredits: number;
  missingEntries: Record<string, number>;
  fixedEntries: Record<string, number>;
  subledgerChecks: {
    accountsReceivable: { ledgerBalance: number; openInvoiceBalance: number; difference: number };
    securityDepositsHeld: { ledgerBalance: number; heldDeposits: number; difference: number };
    ownerFundsPayable: {
      ledgerBalance: number;
      finalizedUnpaidStatements: number;
      difference: number;
    };
  };
  hasIssues: boolean;
}

@Injectable()
export class LedgerReconciliationService {
  private readonly logger = new Logger(LedgerReconciliationService.name);
  private readonly timezone: string;
  private readonly nodeEnv: string;
  private readonly enableManualJobs: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly accountsService: AccountsService,
    private readonly postingService: PostingService,
    private readonly auditService: AuditService,
    private readonly configService: ConfigService,
  ) {
    const app = this.configService.get<AppConfig['app']>('app');
    this.timezone = app?.timezone ?? 'UTC';
    this.nodeEnv = this.configService.get<string>('nodeEnv') ?? 'development';
    this.enableManualJobs = app?.enableManualJobs ?? this.nodeEnv !== 'production';
  }

  @Cron('30 4 * * *', {
    name: 'accounting-daily-reconciliation',
    timeZone: process.env.APP_TIMEZONE || 'UTC',
  })
  async handleDailyCron(): Promise<void> {
    if (this.nodeEnv === 'test') {
      return;
    }
    await this.run(undefined, 'fix');
  }

  async runManual(mode: 'check' | 'fix', dateInput?: string): Promise<ReconciliationReport> {
    if (mode === 'fix' && !this.enableManualJobs) {
      throw new ForbiddenException('Manual reconciliation fix mode is disabled in production.');
    }
    return this.run(dateInput, mode);
  }

  /**
   * Checks (and optionally repairs in `fix` mode) unposted Phase 4/5 records
   * and verifies global double-entry & subledger invariants.
   */
  async run(
    dateInput?: string | Date,
    mode: 'check' | 'fix' = 'check',
  ): Promise<ReconciliationReport> {
    const today = dateInput ? parseCalendarDate(dateInput) : getTodayCalendarDate(this.timezone);
    const runDate = formatCalendarDate(today);

    const missingEntries: Record<string, number> = {
      invoices: 0,
      invoiceVoids: 0,
      payments: 0,
      paymentReversals: 0,
      creditApplications: 0,
      lateFees: 0,
      lateFeeWaivers: 0,
      expenses: 0,
      expenseReversals: 0,
      depositSettlements: 0,
    };
    const fixedEntries: Record<string, number> = { ...missingEntries };

    const handle = async (
      key: keyof typeof missingEntries,
      sourceType: JournalSourceType,
      ids: string[],
      postFn: (id: string) => Promise<boolean>,
    ) => {
      if (ids.length === 0) return;
      const postedRows = await this.prisma.journalEntry.findMany({
        where: { sourceType, sourceId: { in: ids } },
        select: { sourceId: true },
      });
      const postedSet = new Set(postedRows.map((r) => r.sourceId));
      const missingIds = ids.filter((id) => !postedSet.has(id));
      missingEntries[key] = missingIds.length;

      if (mode === 'fix') {
        for (const id of missingIds) {
          const created = await postFn(id);
          if (created) fixedEntries[key] += 1;
        }
      }
    };

    const [
      invoices,
      voidedInvoices,
      payments,
      reversedPayments,
      creditApps,
      lateFeeInvoices,
      waivedInvoices,
      expenses,
      reversedExpenses,
      settledDeposits,
    ] = await Promise.all([
      this.prisma.invoice.findMany({ where: { amount: { gt: 0 } }, select: { id: true } }),
      this.prisma.invoice.findMany({ where: { status: InvoiceStatus.VOID }, select: { id: true } }),
      this.prisma.payment.findMany({ where: { amount: { gt: 0 } }, select: { id: true } }),
      this.prisma.payment.findMany({
        where: { status: PaymentStatus.REVERSED },
        select: { id: true },
      }),
      this.prisma.tenantCreditApplication.findMany({
        where: { amount: { gt: 0 } },
        select: { id: true },
      }),
      this.prisma.invoice.findMany({
        where: { OR: [{ lateFeeAmount: { gt: 0 } }, { lateFeeWaivedAt: { not: null } }] },
        select: { id: true },
      }),
      this.prisma.invoice.findMany({
        where: { lateFeeWaivedAt: { not: null } },
        select: { id: true },
      }),
      this.prisma.expense.findMany({ where: { amount: { gt: 0 } }, select: { id: true } }),
      this.prisma.expense.findMany({
        where: { status: ExpenseStatus.REVERSED },
        select: { id: true },
      }),
      this.prisma.deposit.findMany({
        where: {
          status: {
            in: [DepositStatus.REFUNDED, DepositStatus.PARTIALLY_REFUNDED, DepositStatus.FORFEITED],
          },
          settledAt: { not: null },
        },
        select: { id: true },
      }),
    ]);

    await handle(
      'invoices',
      JournalSourceType.INVOICE,
      invoices.map((i) => i.id),
      (id) => this.postingService.postInvoiceIssued(id),
    );
    await handle(
      'invoiceVoids',
      JournalSourceType.INVOICE_VOID,
      voidedInvoices.map((i) => i.id),
      (id) => this.postingService.postInvoiceVoided(id, 'Reconciliation void backfill'),
    );
    await handle(
      'payments',
      JournalSourceType.PAYMENT,
      payments.map((p) => p.id),
      (id) => this.postingService.postPaymentRecorded(id),
    );
    await handle(
      'paymentReversals',
      JournalSourceType.PAYMENT_REVERSAL,
      reversedPayments.map((p) => p.id),
      (id) =>
        this.postingService.postPaymentReversed(id, 'Reconciliation payment reversal backfill'),
    );
    await handle(
      'creditApplications',
      JournalSourceType.CREDIT_APPLICATION,
      creditApps.map((c) => c.id),
      (id) => this.postingService.postCreditApplication(id),
    );
    await handle(
      'lateFees',
      JournalSourceType.LATE_FEE,
      lateFeeInvoices.map((i) => i.id),
      (id) => this.postingService.postLateFeeApplied(id),
    );
    await handle(
      'lateFeeWaivers',
      JournalSourceType.LATE_FEE_WAIVER,
      waivedInvoices.map((i) => i.id),
      (id) => this.postingService.postLateFeeWaived(id, 'Reconciliation late-fee waiver backfill'),
    );
    await handle(
      'expenses',
      JournalSourceType.EXPENSE,
      expenses.map((e) => e.id),
      (id) => this.postingService.postExpenseRecorded(id),
    );
    await handle(
      'expenseReversals',
      JournalSourceType.EXPENSE_REVERSAL,
      reversedExpenses.map((e) => e.id),
      (id) =>
        this.postingService.postExpenseReversed(id, 'Reconciliation expense reversal backfill'),
    );
    await handle(
      'depositSettlements',
      JournalSourceType.DEPOSIT_SETTLEMENT,
      settledDeposits.map((d) => d.id),
      (id) => this.postingService.postDepositSettlement(id),
    );

    // Global balance check
    const totals = await this.prisma.journalLine.aggregate({
      _sum: { debit: true, credit: true },
    });
    const totalDebits = totals._sum.debit ?? 0;
    const totalCredits = totals._sum.credit ?? 0;
    const isBalanced = totalDebits === totalCredits;

    const getBalanceByCode = async (code: string): Promise<number> => {
      const acc = await this.accountsService.findByCode(code);
      const agg = await this.prisma.journalLine.aggregate({
        where: { accountId: acc.id },
        _sum: { debit: true, credit: true },
      });
      const d = agg._sum.debit ?? 0;
      const c = agg._sum.credit ?? 0;
      return acc.normalBalance === NormalBalance.DEBIT ? d - c : c - d;
    };

    const [
      arLedger,
      depLedger,
      ownerFundsLedger,
      openInvAgg,
      heldDepAgg,
      finalizedStmts,
      completedPayoutsAgg,
    ] = await Promise.all([
      getBalanceByCode(AccountCode.ACCOUNTS_RECEIVABLE),
      getBalanceByCode(AccountCode.SECURITY_DEPOSITS_HELD),
      getBalanceByCode(AccountCode.OWNER_FUNDS_PAYABLE),
      this.prisma.invoice.aggregate({
        where: { status: { not: InvoiceStatus.VOID } },
        _sum: { balance: true },
      }),
      this.prisma.deposit.aggregate({
        where: { status: DepositStatus.HELD },
        _sum: { amount: true },
      }),
      this.prisma.ownerStatement.aggregate({
        where: { status: { in: [OwnerStatementStatus.FINALIZED, OwnerStatementStatus.PAID] } },
        _sum: { netPayout: true },
      }),
      this.prisma.payout.aggregate({
        where: {
          status: 'COMPLETED',
          statement: {
            status: { in: [OwnerStatementStatus.FINALIZED, OwnerStatementStatus.PAID] },
          },
        },
        _sum: { amount: true },
      }),
    ]);

    const openInvoiceBalance = openInvAgg._sum.balance ?? 0;
    const heldDeposits = heldDepAgg._sum.amount ?? 0;
    const finalizedUnpaidStatements =
      (finalizedStmts._sum.netPayout ?? 0) - (completedPayoutsAgg._sum.amount ?? 0);

    const arDiff = arLedger - openInvoiceBalance;
    const depDiff = depLedger - heldDeposits;
    const ownerDiff = ownerFundsLedger - finalizedUnpaidStatements;

    const totalMissing = Object.values(missingEntries).reduce((s, n) => s + n, 0);
    const hasIssues = !isBalanced || totalMissing > 0 || arDiff !== 0 || depDiff !== 0;

    if (hasIssues) {
      this.logger.error(
        `Ledger reconciliation issues (${runDate}, mode=${mode}): balanced=${isBalanced}, missing=${totalMissing}, arDiff=${arDiff}, depDiff=${depDiff}, ownerFundsDiff=${ownerDiff}`,
      );
      await this.auditService.log({
        userId: null,
        action: AuditAction.LEDGER_MISMATCH_DETECTED,
        entity: 'Ledger',
        entityId: runDate,
        after: { mode, isBalanced, missingEntries, arDiff, depDiff, ownerDiff },
      });
    } else {
      this.logger.log(
        `Ledger reconciliation clean (${runDate}, mode=${mode}): debits=${totalDebits}`,
      );
    }

    await this.auditService.log({
      userId: null,
      action: AuditAction.LEDGER_RECONCILED,
      entity: 'Ledger',
      entityId: runDate,
      after: { mode, isBalanced, totalMissing, fixedEntries },
    });

    return {
      runDate,
      mode,
      isBalanced,
      totalDebits,
      totalCredits,
      missingEntries,
      fixedEntries,
      subledgerChecks: {
        accountsReceivable: { ledgerBalance: arLedger, openInvoiceBalance, difference: arDiff },
        securityDepositsHeld: { ledgerBalance: depLedger, heldDeposits, difference: depDiff },
        ownerFundsPayable: {
          ledgerBalance: ownerFundsLedger,
          finalizedUnpaidStatements,
          difference: ownerDiff,
        },
      },
      hasIssues,
    };
  }
}
