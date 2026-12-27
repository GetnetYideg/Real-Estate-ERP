import { Injectable } from '@nestjs/common';
import {
  AccountType,
  InvoiceStatus,
  NormalBalance,
  OwnerStatementStatus,
  PayoutStatus,
  Prisma,
  Role,
} from '@prisma/client';
import { AuthenticatedUser } from '../common';
import { formatCalendarDate, parseCalendarDate } from '../common/utils/date.util';
import { PrismaService } from '../prisma/prisma.service';
import { AccountCode } from './accounts.constants';
import { AccountsService } from './accounts.service';
import { DateRangeReportQueryDto } from './dto/accounting.dto';

export function toCsv(
  headers: string[],
  rows: Array<Array<string | number | boolean | null>>,
): string {
  const escapeCell = (val: string | number | boolean | null): string => {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  return [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join(
    '\r\n',
  );
}

@Injectable()
export class AccountingReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accountsService: AccountsService,
  ) {}

  async getTrialBalance(asOfStr?: string) {
    const asOfDate = asOfStr ? parseCalendarDate(asOfStr) : null;
    const accounts = await this.prisma.account.findMany({ orderBy: { code: 'asc' } });

    const lines = await this.prisma.journalLine.groupBy({
      by: ['accountId'],
      where: asOfDate ? { entry: { entryDate: { lte: asOfDate } } } : undefined,
      _sum: { debit: true, credit: true },
    });
    const byAcc = new Map(
      lines.map((l) => [l.accountId, { d: l._sum.debit ?? 0, c: l._sum.credit ?? 0 }]),
    );

    let totalDebits = 0;
    let totalCredits = 0;

    const rows = accounts.map((acc) => {
      const sums = byAcc.get(acc.id) ?? { d: 0, c: 0 };
      totalDebits += sums.d;
      totalCredits += sums.c;
      const balance = acc.normalBalance === NormalBalance.DEBIT ? sums.d - sums.c : sums.c - sums.d;
      return {
        accountId: acc.id,
        code: acc.code,
        name: acc.name,
        type: acc.type,
        debit: sums.d,
        credit: sums.c,
        balance,
      };
    });

    return {
      asOf: asOfStr ?? null,
      totalDebits,
      totalCredits,
      isBalanced: totalDebits === totalCredits,
      accounts: rows,
    };
  }

  async getIncomeStatement(query: DateRangeReportQueryDto) {
    const fromDate = query.from ? parseCalendarDate(query.from) : null;
    const toDate = query.to ? parseCalendarDate(query.to) : null;

    const entryWhere: Prisma.JournalEntryWhereInput = {};
    if (fromDate || toDate) {
      entryWhere.entryDate = {};
      if (fromDate) entryWhere.entryDate.gte = fromDate;
      if (toDate) entryWhere.entryDate.lte = toDate;
    }

    const lines = await this.prisma.journalLine.findMany({
      where: {
        ...(Object.keys(entryWhere).length > 0 ? { entry: entryWhere } : {}),
        ...(query.propertyId ? { propertyId: query.propertyId } : {}),
        account: { type: { in: [AccountType.INCOME, AccountType.EXPENSE] } },
      },
      include: {
        account: { select: { id: true, code: true, name: true, type: true } },
      },
    });

    const map = new Map<
      string,
      { code: string; name: string; type: AccountType; amount: number }
    >();
    let totalIncome = 0;
    let totalExpenses = 0;

    for (const line of lines) {
      const cur = map.get(line.accountId) ?? {
        code: line.account.code,
        name: line.account.name,
        type: line.account.type,
        amount: 0,
      };
      const delta =
        line.account.type === AccountType.INCOME
          ? line.credit - line.debit
          : line.debit - line.credit;
      cur.amount += delta;
      map.set(line.accountId, cur);
      if (line.account.type === AccountType.INCOME) totalIncome += delta;
      else totalExpenses += delta;
    }

    const items = Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
    return {
      from: query.from ?? null,
      to: query.to ?? null,
      propertyId: query.propertyId ?? null,
      income: items.filter((i) => i.type === AccountType.INCOME),
      expenses: items.filter((i) => i.type === AccountType.EXPENSE),
      totalIncome,
      totalExpenses,
      netIncome: totalIncome - totalExpenses,
    };
  }

  async getBalanceSheet(asOfStr?: string) {
    const tb = await this.getTrialBalance(asOfStr);

    const assets = tb.accounts.filter((a) => a.type === AccountType.ASSET);
    const liabilities = tb.accounts.filter((a) => a.type === AccountType.LIABILITY);
    const equityAccounts = tb.accounts.filter((a) => a.type === AccountType.EQUITY);
    const incomeTotal = tb.accounts
      .filter((a) => a.type === AccountType.INCOME)
      .reduce((s, a) => s + (a.credit - a.debit), 0);
    const expenseTotal = tb.accounts
      .filter((a) => a.type === AccountType.EXPENSE)
      .reduce((s, a) => s + (a.debit - a.credit), 0);
    const currentEarnings = incomeTotal - expenseTotal;

    const totalAssets = assets.reduce((s, a) => s + a.balance, 0);
    const totalLiabilities = liabilities.reduce((s, a) => s + a.balance, 0);
    const totalEquity = equityAccounts.reduce((s, a) => s + a.balance, 0) + currentEarnings;

    return {
      asOf: asOfStr ?? null,
      assets,
      liabilities,
      equity: equityAccounts,
      currentPeriodEarnings: currentEarnings,
      totalAssets,
      totalLiabilities,
      totalEquity,
      isBalanced: totalAssets === totalLiabilities + totalEquity,
    };
  }

  async getReceivablesReconciliation() {
    const arAccount = await this.accountsService.findByCode(AccountCode.ACCOUNTS_RECEIVABLE);
    const [ledgerAgg, invoiceAgg] = await Promise.all([
      this.prisma.journalLine.aggregate({
        where: { accountId: arAccount.id },
        _sum: { debit: true, credit: true },
      }),
      this.prisma.invoice.aggregate({
        where: { status: { not: InvoiceStatus.VOID } },
        _sum: { balance: true },
      }),
    ]);

    const ledgerBalance = (ledgerAgg._sum.debit ?? 0) - (ledgerAgg._sum.credit ?? 0);
    const subledgerInvoiceTotal = invoiceAgg._sum.balance ?? 0;

    return {
      accountCode: AccountCode.ACCOUNTS_RECEIVABLE,
      ledgerBalance,
      subledgerInvoiceTotal,
      difference: ledgerBalance - subledgerInvoiceTotal,
      reconciled: ledgerBalance === subledgerInvoiceTotal,
    };
  }

  async getOwnerFundsReport(asOfStr?: string) {
    const asOfDate = asOfStr ? parseCalendarDate(asOfStr) : null;
    const ownerPayableAcc = await this.accountsService.findByCode(AccountCode.OWNER_FUNDS_PAYABLE);

    const [owners, lines, statements, payouts] = await Promise.all([
      this.prisma.owner.findMany({ where: { deletedAt: null }, select: { id: true, name: true } }),
      this.prisma.journalLine.groupBy({
        by: ['ownerId'],
        where: {
          accountId: ownerPayableAcc.id,
          ...(asOfDate ? { entry: { entryDate: { lte: asOfDate } } } : {}),
        },
        _sum: { debit: true, credit: true },
      }),
      this.prisma.ownerStatement.groupBy({
        by: ['ownerId'],
        where: { status: { in: [OwnerStatementStatus.FINALIZED, OwnerStatementStatus.PAID] } },
        _sum: { netPayout: true },
      }),
      this.prisma.payout.groupBy({
        by: ['ownerId'],
        where: { status: PayoutStatus.COMPLETED },
        _sum: { amount: true },
      }),
    ]);

    const ledgerByOwner = new Map(
      lines.map((l) => [l.ownerId ?? '', (l._sum.credit ?? 0) - (l._sum.debit ?? 0)]),
    );
    const stmtsByOwner = new Map(statements.map((s) => [s.ownerId, s._sum.netPayout ?? 0]));
    const paysByOwner = new Map(payouts.map((p) => [p.ownerId, p._sum.amount ?? 0]));

    let totalLedger = 0;
    let totalFinalizedUnpaid = 0;

    const rows = owners.map((o) => {
      const ledgerBalance = ledgerByOwner.get(o.id) ?? 0;
      const finalizedUnpaid = (stmtsByOwner.get(o.id) ?? 0) - (paysByOwner.get(o.id) ?? 0);
      totalLedger += ledgerBalance;
      totalFinalizedUnpaid += finalizedUnpaid;
      return {
        ownerId: o.id,
        ownerName: o.name,
        ledgerBalance,
        finalizedUnpaidStatements: finalizedUnpaid,
        unreleasedCollectionsDelta: ledgerBalance - finalizedUnpaid,
      };
    });

    return {
      asOf: asOfStr ?? null,
      totalLedgerBalance: totalLedger,
      totalFinalizedUnpaidStatements: totalFinalizedUnpaid,
      owners: rows,
    };
  }

  async getPropertyProfitability(query: DateRangeReportQueryDto, requester: AuthenticatedUser) {
    const fromDate = query.from ? parseCalendarDate(query.from) : null;
    const toDate = query.to ? parseCalendarDate(query.to) : null;

    const propWhere: Prisma.PropertyWhereInput = { deletedAt: null };
    if (requester.role === Role.OWNER) {
      propWhere.owner = { userId: requester.id, deletedAt: null };
    }
    if (query.propertyId) propWhere.id = query.propertyId;

    const properties = await this.prisma.property.findMany({
      where: propWhere,
      select: { id: true, name: true, ownerId: true },
    });
    const propIds = properties.map((p) => p.id);

    const lines = await this.prisma.ownerStatementLine.findMany({
      where: {
        propertyId: { in: propIds },
        statement: {
          status: { in: [OwnerStatementStatus.FINALIZED, OwnerStatementStatus.PAID] },
        },
        ...(fromDate || toDate
          ? {
              date: {
                ...(fromDate ? { gte: fromDate } : {}),
                ...(toDate ? { lte: toDate } : {}),
              },
            }
          : {}),
      },
      select: { propertyId: true, type: true, amount: true },
    });

    const stats = new Map<
      string,
      { rentCollected: number; lateFees: number; managementFee: number; expenses: number }
    >();

    for (const line of lines) {
      if (!line.propertyId) continue;
      const cur = stats.get(line.propertyId) ?? {
        rentCollected: 0,
        lateFees: 0,
        managementFee: 0,
        expenses: 0,
      };
      if (line.type === 'RENT') cur.rentCollected += line.amount;
      else if (line.type === 'LATE_FEE') cur.lateFees += line.amount;
      else if (line.type === 'MANAGEMENT_FEE') cur.managementFee += -line.amount;
      else if (line.type === 'EXPENSE') cur.expenses += -line.amount;
      stats.set(line.propertyId, cur);
    }

    const rows = properties.map((p) => {
      const s = stats.get(p.id) ?? {
        rentCollected: 0,
        lateFees: 0,
        managementFee: 0,
        expenses: 0,
      };
      return {
        propertyId: p.id,
        propertyName: p.name,
        ...s,
        netToOwner: s.rentCollected + s.lateFees - s.managementFee - s.expenses,
      };
    });

    return {
      from: query.from ?? null,
      to: query.to ?? null,
      properties: rows,
    };
  }

  async getCashFlow(query: DateRangeReportQueryDto) {
    const cashAcc = await this.accountsService.findByCode(AccountCode.CASH_BANK);
    const fromDate = query.from ? parseCalendarDate(query.from) : null;
    const toDate = query.to ? parseCalendarDate(query.to) : null;

    const lines = await this.prisma.journalLine.findMany({
      where: {
        accountId: cashAcc.id,
        ...(fromDate || toDate
          ? {
              entry: {
                entryDate: {
                  ...(fromDate ? { gte: fromDate } : {}),
                  ...(toDate ? { lte: toDate } : {}),
                },
              },
            }
          : {}),
      },
      include: {
        entry: {
          select: { entryNumber: true, entryDate: true, sourceType: true, description: true },
        },
      },
      orderBy: [{ entry: { entryDate: 'asc' } }, { createdAt: 'asc' }],
    });

    let totalInflows = 0;
    let totalOutflows = 0;

    const items = lines.map((l) => {
      totalInflows += l.debit;
      totalOutflows += l.credit;
      return {
        date: formatCalendarDate(l.entry.entryDate),
        entryNumber: l.entry.entryNumber,
        sourceType: l.entry.sourceType,
        description: l.entry.description,
        inflow: l.debit,
        outflow: l.credit,
      };
    });

    return {
      from: query.from ?? null,
      to: query.to ?? null,
      totalInflows,
      totalOutflows,
      netCashFlow: totalInflows - totalOutflows,
      lines: items,
    };
  }
}
