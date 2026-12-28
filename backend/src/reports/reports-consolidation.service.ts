import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CostBorneBy,
  ExpenseStatus,
  InvoiceStatus,
  InvoiceType,
  LeaseStatus,
  OwnerStatementStatus,
  PaymentStatus,
  PayoutStatus,
  Role,
  UnitStatus,
  WorkOrderStatus,
} from '@prisma/client';
import { AccountCode } from '../accounting/accounts.constants';
import { BillingReportsService } from '../billing/billing-reports.service';
import { AuthenticatedUser, buildPaginatedResponse } from '../common';
import {
  addDays,
  diffDays,
  formatCalendarDate,
  getTodayCalendarDate,
  parseCalendarDate,
} from '../common/utils/date.util';
import { roundHalfUpRatio } from '../common/utils/money.util';
import { AppConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { AnalyticsQueriesService } from './analytics-queries.service';
import { AnalyticsReportQueryDto } from './dto/reports.dto';
import {
  computeAverageDays,
  computeAverageVacancyDays,
  computeOnTimePaymentRate,
  computeRenewalRate,
} from './kpi-definitions';

@Injectable()
export class ReportsConsolidationService {
  private readonly timezone: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly analytics: AnalyticsQueriesService,
    private readonly billingReportsService: BillingReportsService,
    private readonly configService: ConfigService,
  ) {
    const app = this.configService.get<AppConfig['app']>('app');
    this.timezone = app?.timezone ?? 'UTC';
  }

  async getOccupancyReport(query: AnalyticsReportQueryDto, requester: AuthenticatedUser) {
    const scope = await this.analytics.resolveScope(requester, query.propertyId);
    const asOfDate = query.asOf
      ? parseCalendarDate(query.asOf)
      : getTodayCalendarDate(this.timezone);
    const snapshot = await this.analytics.getOccupancySnapshot(scope);
    const durations = await this.analytics.getAverageVacancyDays(scope, asOfDate);

    const vacantUnits = await this.prisma.unit.findMany({
      where: { ...this.analytics.buildUnitWhere(scope), status: UnitStatus.VACANT },
      select: {
        id: true,
        unitNumber: true,
        baseRent: true,
        createdAt: true,
        property: { select: { id: true, name: true } },
        leases: {
          where: { status: { in: [LeaseStatus.EXPIRED, LeaseStatus.TERMINATED] } },
          select: { endDate: true, terminatedAt: true },
          orderBy: { endDate: 'desc' },
          take: 1,
        },
      },
      orderBy: [{ propertyId: 'asc' }, { unitNumber: 'asc' }],
    });

    const rows = vacantUnits.map((u) => {
      const last = u.leases[0];
      const vacantSince = last
        ? (last.terminatedAt ?? last.endDate)
        : parseCalendarDate(u.createdAt);
      return {
        unitId: u.id,
        propertyId: u.property.id,
        propertyName: u.property.name,
        unitNumber: u.unitNumber,
        baseRent: u.baseRent,
        vacantSince: formatCalendarDate(vacantSince),
        daysVacant: Math.max(0, diffDays(vacantSince, asOfDate)),
      };
    });

    return {
      asOf: formatCalendarDate(asOfDate),
      summary: {
        ...snapshot,
        averageVacancyDays: computeAverageVacancyDays(durations),
      },
      vacantUnits: rows,
    };
  }

  async getRentRoll(query: AnalyticsReportQueryDto, requester: AuthenticatedUser) {
    const scope = await this.analytics.resolveScope(requester, query.propertyId);
    const asOfDate = query.asOf
      ? parseCalendarDate(query.asOf)
      : getTodayCalendarDate(this.timezone);

    const units = await this.prisma.unit.findMany({
      where: this.analytics.buildUnitWhere(scope),
      select: {
        id: true,
        unitNumber: true,
        baseRent: true,
        status: true,
        property: { select: { id: true, name: true } },
        leases: {
          where: { status: { in: [LeaseStatus.ACTIVE, LeaseStatus.EXPIRING] } },
          select: {
            id: true,
            startDate: true,
            endDate: true,
            rentAmount: true,
            depositAmount: true,
            tenant: {
              select: {
                id: true,
                name: true,
                payments: {
                  where: { status: PaymentStatus.COMPLETED },
                  orderBy: { paidAt: 'desc' },
                  take: 1,
                  select: { paidAt: true },
                },
              },
            },
            invoices: {
              where: { status: { not: InvoiceStatus.VOID }, balance: { gt: 0 } },
              select: { balance: true },
            },
          },
          orderBy: { startDate: 'desc' },
          take: 1,
        },
      },
      orderBy: [{ propertyId: 'asc' }, { unitNumber: 'asc' }],
    });

    const rows = units.map((u) => {
      const lease = u.leases[0];
      const balance = lease ? lease.invoices.reduce((s, i) => s + i.balance, 0) : 0;
      const lastPaymentDate = lease?.tenant.payments[0]?.paidAt
        ? formatCalendarDate(lease.tenant.payments[0].paidAt)
        : null;
      return {
        unitId: u.id,
        propertyId: u.property.id,
        propertyName: u.property.name,
        unitNumber: u.unitNumber,
        status: u.status,
        baseRent: u.baseRent,
        tenantName: lease?.tenant.name ?? null,
        leaseStart: lease ? formatCalendarDate(lease.startDate) : null,
        leaseEnd: lease ? formatCalendarDate(lease.endDate) : null,
        rentAmount: lease?.rentAmount ?? null,
        depositAmount: lease?.depositAmount ?? null,
        balance,
        lastPaymentDate,
      };
    });

    const skip = (query.page - 1) * query.limit;
    return {
      asOf: formatCalendarDate(asOfDate),
      allRows: rows,
      ...buildPaginatedResponse(
        rows.slice(skip, skip + query.limit),
        rows.length,
        query.page,
        query.limit,
      ),
    };
  }

  async getLeaseExpiryReport(query: AnalyticsReportQueryDto, requester: AuthenticatedUser) {
    const scope = await this.analytics.resolveScope(requester, query.propertyId);
    const asOfDate = query.asOf
      ? parseCalendarDate(query.asOf)
      : getTodayCalendarDate(this.timezone);
    const withinDays = query.within ?? 90;
    const cutoff = addDays(asOfDate, withinDays);

    const [expiring, endedCount, renewedCount] = await Promise.all([
      this.prisma.lease.findMany({
        where: {
          status: { in: [LeaseStatus.ACTIVE, LeaseStatus.EXPIRING] },
          endDate: { gte: asOfDate, lte: cutoff },
          unit: this.analytics.buildUnitWhere(scope),
        },
        select: {
          id: true,
          startDate: true,
          endDate: true,
          rentAmount: true,
          status: true,
          tenant: { select: { name: true } },
          unit: { select: { unitNumber: true, property: { select: { name: true } } } },
          renewals: { select: { id: true, status: true }, take: 1 },
        },
        orderBy: { endDate: 'asc' },
      }),
      this.prisma.lease.count({
        where: {
          status: { in: [LeaseStatus.EXPIRED, LeaseStatus.TERMINATED] },
          endDate: { gte: addDays(asOfDate, -withinDays), lte: asOfDate },
          unit: this.analytics.buildUnitWhere(scope),
        },
      }),
      this.prisma.lease.count({
        where: {
          renewedFromLeaseId: { not: null },
          createdAt: { gte: addDays(asOfDate, -withinDays) },
          unit: this.analytics.buildUnitWhere(scope),
        },
      }),
    ]);

    const lengths = expiring.map((l) => diffDays(l.startDate, l.endDate) + 1);
    const rows = expiring.map((l) => ({
      leaseId: l.id,
      propertyName: l.unit.property.name,
      unitNumber: l.unit.unitNumber,
      tenantName: l.tenant.name,
      endDate: formatCalendarDate(l.endDate),
      daysRemaining: diffDays(asOfDate, l.endDate),
      rentAmount: l.rentAmount,
      status: l.status,
      hasRenewalDraft: l.renewals.length > 0,
      renewalStatus: l.renewals[0]?.status ?? null,
    }));

    return {
      asOf: formatCalendarDate(asOfDate),
      withinDays,
      renewalRate: computeRenewalRate(renewedCount, endedCount),
      averageLeaseLengthDays: computeAverageDays(lengths),
      rows,
    };
  }

  async getTenantPaymentBehavior(query: AnalyticsReportQueryDto) {
    const fromDate = query.from ? parseCalendarDate(query.from) : null;
    const toDate = query.to ? parseCalendarDate(query.to) : null;

    const [payments, lateFeeInvoices] = await Promise.all([
      this.prisma.payment.findMany({
        where: {
          status: PaymentStatus.COMPLETED,
          invoice: { type: InvoiceType.RENT },
          ...(fromDate || toDate
            ? {
                paidAt: {
                  ...(fromDate ? { gte: fromDate } : {}),
                  ...(toDate ? { lte: toDate } : {}),
                },
              }
            : {}),
        },
        select: {
          tenantId: true,
          paidAt: true,
          tenant: { select: { name: true } },
          invoice: { select: { dueDate: true, issueDate: true } },
        },
      }),
      this.prisma.invoice.findMany({
        where: {
          lateFeeAmount: { gt: 0 },
          ...(fromDate || toDate
            ? {
                dueDate: {
                  ...(fromDate ? { gte: fromDate } : {}),
                  ...(toDate ? { lte: toDate } : {}),
                },
              }
            : {}),
        },
        select: { lateFeeAmount: true, lease: { select: { tenantId: true } } },
      }),
    ]);

    const map = new Map<
      string,
      {
        tenantId: string;
        tenantName: string;
        totalPayments: number;
        onTimeCount: number;
        lateCount: number;
        daysLate: number[];
        totalLateFees: number;
      }
    >();

    for (const p of payments) {
      const cur = map.get(p.tenantId) ?? {
        tenantId: p.tenantId,
        tenantName: p.tenant.name,
        totalPayments: 0,
        onTimeCount: 0,
        lateCount: 0,
        daysLate: [],
        totalLateFees: 0,
      };
      cur.totalPayments += 1;
      const diff = diffDays(p.invoice.dueDate, p.paidAt);
      if (diff <= 0) {
        cur.onTimeCount += 1;
      } else {
        cur.lateCount += 1;
        cur.daysLate.push(diff);
      }
      map.set(p.tenantId, cur);
    }

    for (const inv of lateFeeInvoices) {
      const entry = map.get(inv.lease.tenantId);
      if (entry) entry.totalLateFees += inv.lateFeeAmount;
    }

    const rows = Array.from(map.values())
      .map((t) => ({
        tenantId: t.tenantId,
        tenantName: t.tenantName,
        totalPayments: t.totalPayments,
        onTimeCount: t.onTimeCount,
        latePaymentCount: t.lateCount,
        onTimeRate: computeOnTimePaymentRate(t.onTimeCount, t.totalPayments),
        averageDaysLate: computeAverageDays(t.daysLate),
        totalLateFees: t.totalLateFees,
      }))
      .sort((a, b) => b.latePaymentCount - a.latePaymentCount);

    return { from: query.from ?? null, to: query.to ?? null, rows };
  }

  async getVendorPerformanceReport(query: AnalyticsReportQueryDto) {
    const fromDate = query.from ? parseCalendarDate(query.from) : null;
    const toDate = query.to ? parseCalendarDate(query.to) : null;

    const vendors = await this.prisma.vendor.findMany({
      where: { deletedAt: null },
      select: {
        id: true,
        name: true,
        category: true,
        averageRating: true,
        ratingCount: true,
        workOrders: {
          where: {
            status: { in: [WorkOrderStatus.COMPLETED, WorkOrderStatus.CLOSED] },
            ...(fromDate || toDate
              ? {
                  completedAt: {
                    ...(fromDate ? { gte: fromDate } : {}),
                    ...(toDate ? { lte: new Date(toDate.getTime() + 86_399_999) } : {}),
                  },
                }
              : {}),
          },
          select: { assignedAt: true, completedAt: true, actualCost: true },
        },
      },
      orderBy: { name: 'asc' },
    });

    const rows = vendors.map((v) => {
      let totalCost = 0;
      let costCount = 0;
      let totalHours = 0;
      let hrsCount = 0;
      for (const wo of v.workOrders) {
        if (wo.actualCost !== null) {
          totalCost += wo.actualCost;
          costCount += 1;
        }
        if (wo.assignedAt && wo.completedAt) {
          const hrs = (wo.completedAt.getTime() - wo.assignedAt.getTime()) / 3_600_000;
          if (hrs >= 0) {
            totalHours += hrs;
            hrsCount += 1;
          }
        }
      }
      return {
        vendorId: v.id,
        name: v.name,
        category: v.category,
        jobsCompleted: v.workOrders.length,
        averageCost: costCount === 0 ? null : roundHalfUpRatio(totalCost, 1, costCount),
        averageCompletionHours:
          hrsCount === 0 ? null : Math.round((totalHours / hrsCount) * 100) / 100,
        averageRating: v.averageRating ? Number(v.averageRating) : null,
        ratingCount: v.ratingCount,
      };
    });

    return { from: query.from ?? null, to: query.to ?? null, rows };
  }

  async getExpensesByCategory(query: AnalyticsReportQueryDto, requester: AuthenticatedUser) {
    const scope = await this.analytics.resolveScope(requester, query.propertyId);
    const fromDate = query.from ? parseCalendarDate(query.from) : null;
    const toDate = query.to ? parseCalendarDate(query.to) : null;

    const exps = await this.prisma.expense.findMany({
      where: {
        status: ExpenseStatus.RECORDED,
        property: this.analytics.buildPropertyWhere(scope),
        ...(fromDate || toDate
          ? {
              expenseDate: {
                ...(fromDate ? { gte: fromDate } : {}),
                ...(toDate ? { lte: toDate } : {}),
              },
            }
          : {}),
      },
      select: { category: true, costBorneBy: true, amount: true },
    });

    const byCat = new Map<string, { category: string; count: number; totalAmount: number }>();
    const byBearer: Record<CostBorneBy, number> = { OWNER: 0, TENANT: 0, COMPANY: 0 };
    let grandTotal = 0;

    for (const e of exps) {
      const cur = byCat.get(e.category) ?? { category: e.category, count: 0, totalAmount: 0 };
      cur.count += 1;
      cur.totalAmount += e.amount;
      byCat.set(e.category, cur);
      byBearer[e.costBorneBy] += e.amount;
      grandTotal += e.amount;
    }

    return {
      from: query.from ?? null,
      to: query.to ?? null,
      totalAmount: grandTotal,
      shareByCostBorneBy: byBearer,
      categories: Array.from(byCat.values()).sort((a, b) => b.totalAmount - a.totalAmount),
    };
  }

  async getOwnerSummary(query: AnalyticsReportQueryDto, requester: AuthenticatedUser) {
    let targetOwnerId = query.ownerId;
    if (requester.role === Role.OWNER) {
      const own = await this.prisma.owner.findFirst({
        where: { userId: requester.id, deletedAt: null },
        select: { id: true },
      });
      if (!own) throw new ForbiddenException('Owner profile not found.');
      if (targetOwnerId && targetOwnerId !== own.id) {
        throw new ForbiddenException('You can only view your own owner summary.');
      }
      targetOwnerId = own.id;
    }

    if (!targetOwnerId) {
      throw new BadRequestException('ownerId is required.');
    }

    const owner = await this.prisma.owner.findFirst({
      where: { id: targetOwnerId, deletedAt: null },
      select: { id: true, name: true },
    });
    if (!owner) throw new NotFoundException('Owner not found.');

    const today = getTodayCalendarDate(this.timezone);
    const fromDate = query.from
      ? parseCalendarDate(query.from)
      : new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
    const toDate = query.to ? parseCalendarDate(query.to) : today;

    const scope = {
      role: requester.role,
      userId: requester.id,
      ownerId: owner.id,
      propertyId: null,
    };
    const [occ, rent, expenses, stmtsAgg, payoutsAgg] = await Promise.all([
      this.analytics.getOccupancySnapshot(scope),
      this.analytics.getRentBilledAndCollected(scope, fromDate, toDate),
      this.analytics.getExpensesTotal(scope, fromDate, toDate, CostBorneBy.OWNER),
      this.prisma.ownerStatement.aggregate({
        where: {
          ownerId: owner.id,
          status: { in: [OwnerStatementStatus.FINALIZED, OwnerStatementStatus.PAID] },
          periodStart: { gte: fromDate },
          periodEnd: { lte: toDate },
        },
        _sum: { managementFee: true, netPayout: true, lateFees: true },
      }),
      this.prisma.payout.aggregate({
        where: {
          ownerId: owner.id,
          status: PayoutStatus.COMPLETED,
          paidAt: { gte: fromDate, lte: toDate },
        },
        _sum: { amount: true },
      }),
    ]);

    return {
      ownerId: owner.id,
      ownerName: owner.name,
      from: formatCalendarDate(fromDate),
      to: formatCalendarDate(toDate),
      occupancy: occ,
      grossRentCollected: rent.collected,
      managementFees: stmtsAgg._sum.managementFee ?? 0,
      ownerLateFees: stmtsAgg._sum.lateFees ?? 0,
      expensesDeducted: expenses,
      netStatementsTotal: stmtsAgg._sum.netPayout ?? 0,
      totalPayoutsReceived: payoutsAgg._sum.amount ?? 0,
    };
  }

  /**
   * Live cross-report consistency check endpoint (/reports/health).
   */
  async getReportsHealth(asOfInput?: string) {
    const asOfDate = asOfInput ? parseCalendarDate(asOfInput) : getTodayCalendarDate(this.timezone);
    const monthStart = new Date(Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth() + 1, 0));
    const staffScope = { role: Role.ADMIN, userId: 'system', ownerId: null, propertyId: null };

    const [
      rentMetrics,
      rawPaymentsAgg,
      overdueSummary,
      arrearsReport,
      occSnapshot,
      unitCounts,
      mgmtFeeLedger,
      stmtFeeAgg,
      arLedger,
      openInvAgg,
    ] = await Promise.all([
      this.analytics.getRentBilledAndCollected(staffScope, monthStart, monthEnd),
      this.prisma.payment.aggregate({
        where: {
          status: PaymentStatus.COMPLETED,
          paidAt: { gte: monthStart, lte: monthEnd },
          invoice: { type: InvoiceType.RENT },
        },
        _sum: { amount: true },
      }),
      this.analytics.getOverdueSummary(staffScope, asOfDate),
      this.billingReportsService.getArrearsReport(asOfDate),
      this.analytics.getOccupancySnapshot(staffScope),
      this.prisma.unit.groupBy({
        by: ['status'],
        where: { deletedAt: null },
        _count: { id: true },
      }),
      this.analytics.getAccountBalance(AccountCode.MANAGEMENT_FEE_INCOME),
      this.prisma.ownerStatement.aggregate({
        where: { status: { in: [OwnerStatementStatus.FINALIZED, OwnerStatementStatus.PAID] } },
        _sum: { managementFee: true },
      }),
      this.analytics.getAccountBalance(AccountCode.ACCOUNTS_RECEIVABLE),
      this.prisma.invoice.aggregate({
        where: { status: { not: InvoiceStatus.VOID } },
        _sum: { balance: true },
      }),
    ]);

    const unitTotal = unitCounts.reduce((s, r) => s + r._count.id, 0);
    const arrearsOverdueOnly =
      arrearsReport.totals.days1To30 +
      arrearsReport.totals.days31To60 +
      arrearsReport.totals.days61To90 +
      arrearsReport.totals.days90Plus;

    const checks = [
      {
        name: 'rent_collected_matches_payments',
        expected: rawPaymentsAgg._sum.amount ?? 0,
        actual: rentMetrics.collected,
        difference: rentMetrics.collected - (rawPaymentsAgg._sum.amount ?? 0),
        passed: rentMetrics.collected === (rawPaymentsAgg._sum.amount ?? 0),
      },
      {
        name: 'overdue_total_matches_arrears_report',
        expected: arrearsOverdueOnly,
        actual: overdueSummary.overdueTotal,
        difference: overdueSummary.overdueTotal - arrearsOverdueOnly,
        passed: overdueSummary.overdueTotal === arrearsOverdueOnly,
      },
      {
        name: 'occupancy_unit_count_matches_units_table',
        expected: unitTotal,
        actual: occSnapshot.totalUnits,
        difference: occSnapshot.totalUnits - unitTotal,
        passed: occSnapshot.totalUnits === unitTotal,
      },
      {
        name: 'management_fee_income_matches_finalized_statements',
        expected: stmtFeeAgg._sum.managementFee ?? 0,
        actual: mgmtFeeLedger,
        difference: mgmtFeeLedger - (stmtFeeAgg._sum.managementFee ?? 0),
        passed: mgmtFeeLedger === (stmtFeeAgg._sum.managementFee ?? 0),
      },
      {
        name: 'ar_ledger_matches_open_invoice_balances',
        expected: openInvAgg._sum.balance ?? 0,
        actual: arLedger,
        difference: arLedger - (openInvAgg._sum.balance ?? 0),
        passed: arLedger === (openInvAgg._sum.balance ?? 0),
      },
    ];

    return {
      asOf: formatCalendarDate(asOfDate),
      healthy: checks.every((c) => c.passed),
      checks,
    };
  }
}
