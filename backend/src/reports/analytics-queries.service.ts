import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  CostBorneBy,
  ExpenseStatus,
  InvoiceStatus,
  InvoiceType,
  LeaseStatus,
  NormalBalance,
  OwnerStatementStatus,
  PaymentStatus,
  Prisma,
  Role,
  UnitStatus,
  WorkOrderPriority,
  WorkOrderStatus,
} from '@prisma/client';
import { AccountCode } from '../accounting/accounts.constants';
import { AccountsService } from '../accounting/accounts.service';
import { AuthenticatedUser } from '../common';
import { addDays, diffDays, parseCalendarDate } from '../common/utils/date.util';
import { PrismaService } from '../prisma/prisma.service';
import {
  computeCollectionRate,
  computeEconomicOccupancyRate,
  computePhysicalOccupancyRate,
} from './kpi-definitions';

export interface AnalyticsScope {
  role: Role;
  userId: string;
  ownerId: string | null;
  propertyId: string | null;
}

@Injectable()
export class AnalyticsQueriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accountsService: AccountsService,
  ) {}

  /**
   * Resolves and strictly validates viewer scope for properties/owners.
   * Cross-owner propertyId queries always reject with 403 Forbidden.
   */
  async resolveScope(
    requester: AuthenticatedUser,
    requestedPropertyId?: string,
  ): Promise<AnalyticsScope> {
    let ownerId: string | null = null;

    if (requester.role === Role.OWNER) {
      const owner = await this.prisma.owner.findFirst({
        where: { userId: requester.id, deletedAt: null },
        select: { id: true },
      });
      if (!owner) {
        throw new ForbiddenException('Owner profile not found.');
      }
      ownerId = owner.id;
    }

    if (requestedPropertyId) {
      const prop = await this.prisma.property.findFirst({
        where: { id: requestedPropertyId, deletedAt: null },
        select: { id: true, ownerId: true },
      });
      if (!prop) {
        throw new NotFoundException('Property not found.');
      }
      if (ownerId && prop.ownerId !== ownerId) {
        throw new ForbiddenException('You do not have permission to access this property.');
      }
    }

    return {
      role: requester.role,
      userId: requester.id,
      ownerId,
      propertyId: requestedPropertyId ?? null,
    };
  }

  buildUnitWhere(scope: AnalyticsScope): Prisma.UnitWhereInput {
    const where: Prisma.UnitWhereInput = {
      deletedAt: null,
      property: {
        deletedAt: null,
        ...(scope.ownerId ? { ownerId: scope.ownerId } : {}),
      },
    };
    if (scope.propertyId) {
      where.propertyId = scope.propertyId;
    }
    return where;
  }

  buildPropertyWhere(scope: AnalyticsScope): Prisma.PropertyWhereInput {
    return {
      deletedAt: null,
      ...(scope.ownerId ? { ownerId: scope.ownerId } : {}),
      ...(scope.propertyId ? { id: scope.propertyId } : {}),
    };
  }

  async getOccupancySnapshot(scope: AnalyticsScope) {
    const unitWhere = this.buildUnitWhere(scope);
    const [grouped, potentialAgg] = await Promise.all([
      this.prisma.unit.groupBy({
        by: ['status'],
        where: unitWhere,
        _count: { id: true },
      }),
      this.prisma.unit.aggregate({
        where: { ...unitWhere, status: { not: UnitStatus.UNDER_MAINTENANCE } },
        _sum: { baseRent: true },
      }),
    ]);

    const counts: Record<UnitStatus, number> = {
      VACANT: 0,
      OCCUPIED: 0,
      UNDER_MAINTENANCE: 0,
    };
    for (const row of grouped) {
      counts[row.status] = row._count.id;
    }
    const total = counts.VACANT + counts.OCCUPIED + counts.UNDER_MAINTENANCE;
    const physicalOccupancyRate = computePhysicalOccupancyRate(
      counts.OCCUPIED,
      total,
      counts.UNDER_MAINTENANCE,
    );

    return {
      totalUnits: total,
      occupiedUnits: counts.OCCUPIED,
      vacantUnits: counts.VACANT,
      underMaintenanceUnits: counts.UNDER_MAINTENANCE,
      potentialBaseRent: potentialAgg._sum.baseRent ?? 0,
      physicalOccupancyRate,
    };
  }

  async getRentBilledAndCollected(scope: AnalyticsScope, fromDate: Date, toDate: Date) {
    const unitFilter: Prisma.UnitWhereInput = {
      deletedAt: null,
      property: {
        deletedAt: null,
        ...(scope.ownerId ? { ownerId: scope.ownerId } : {}),
      },
      ...(scope.propertyId ? { propertyId: scope.propertyId } : {}),
    };

    const [billedAgg, collectedAgg] = await Promise.all([
      this.prisma.invoice.aggregate({
        where: {
          status: { not: InvoiceStatus.VOID },
          type: InvoiceType.RENT,
          issueDate: { gte: fromDate, lte: toDate },
          lease: { unit: unitFilter },
        },
        _sum: { totalAmount: true },
        _count: { id: true },
      }),
      this.prisma.payment.aggregate({
        where: {
          status: PaymentStatus.COMPLETED,
          paidAt: { gte: fromDate, lte: toDate },
          invoice: {
            type: InvoiceType.RENT,
            lease: { unit: unitFilter },
          },
        },
        _sum: { amount: true },
        _count: { id: true },
      }),
    ]);

    const billed = billedAgg._sum.totalAmount ?? 0;
    const collected = collectedAgg._sum.amount ?? 0;

    return {
      billed,
      billedCount: billedAgg._count.id,
      collected,
      collectedCount: collectedAgg._count.id,
      collectionRate: computeCollectionRate(collected, billed),
    };
  }

  async getOverdueSummary(scope: AnalyticsScope, asOfDate: Date) {
    const unitFilter: Prisma.UnitWhereInput = {
      deletedAt: null,
      property: {
        deletedAt: null,
        ...(scope.ownerId ? { ownerId: scope.ownerId } : {}),
      },
      ...(scope.propertyId ? { propertyId: scope.propertyId } : {}),
    };

    const agg = await this.prisma.invoice.aggregate({
      where: {
        status: { not: InvoiceStatus.VOID },
        balance: { gt: 0 },
        dueDate: { lt: asOfDate },
        lease: { unit: unitFilter },
      },
      _sum: { balance: true },
      _count: { id: true },
    });

    return {
      overdueTotal: agg._sum.balance ?? 0,
      overdueCount: agg._count.id,
    };
  }

  async getOpenWorkOrdersSummary(scope: AnalyticsScope) {
    const rows = await this.prisma.workOrder.groupBy({
      by: ['priority'],
      where: {
        status: {
          in: [WorkOrderStatus.OPEN, WorkOrderStatus.ASSIGNED, WorkOrderStatus.IN_PROGRESS],
        },
        property: this.buildPropertyWhere(scope),
      },
      _count: { id: true },
    });

    const byPriority: Record<WorkOrderPriority, number> = {
      LOW: 0,
      MEDIUM: 0,
      HIGH: 0,
      EMERGENCY: 0,
    };
    for (const r of rows) {
      byPriority[r.priority] = r._count.id;
    }

    return {
      total: byPriority.LOW + byPriority.MEDIUM + byPriority.HIGH + byPriority.EMERGENCY,
      emergencyCount: byPriority.EMERGENCY,
      byPriority,
    };
  }

  async getExpiringLeasesCounts(scope: AnalyticsScope, asOfDate: Date) {
    const baseWhere: Prisma.LeaseWhereInput = {
      status: { in: [LeaseStatus.ACTIVE, LeaseStatus.EXPIRING] },
      unit: this.buildUnitWhere(scope),
    };

    const [d30, d60, d90] = await Promise.all([
      this.prisma.lease.count({
        where: { ...baseWhere, endDate: { gte: asOfDate, lte: addDays(asOfDate, 30) } },
      }),
      this.prisma.lease.count({
        where: { ...baseWhere, endDate: { gte: asOfDate, lte: addDays(asOfDate, 60) } },
      }),
      this.prisma.lease.count({
        where: { ...baseWhere, endDate: { gte: asOfDate, lte: addDays(asOfDate, 90) } },
      }),
    ]);

    return { within30Days: d30, within60Days: d60, within90Days: d90 };
  }

  async getExpensesTotal(
    scope: AnalyticsScope,
    fromDate: Date,
    toDate: Date,
    costBorneBy?: CostBorneBy,
  ): Promise<number> {
    const agg = await this.prisma.expense.aggregate({
      where: {
        status: ExpenseStatus.RECORDED,
        expenseDate: { gte: fromDate, lte: toDate },
        ...(costBorneBy ? { costBorneBy } : {}),
        property: this.buildPropertyWhere(scope),
      },
      _sum: { amount: true },
    });
    return agg._sum.amount ?? 0;
  }

  async getAccountBalance(
    code: string,
    options?: { from?: Date; to?: Date; ownerId?: string | null; propertyId?: string | null },
  ): Promise<number> {
    const acc = await this.accountsService.findByCode(code);
    const entryDate: Prisma.DateTimeFilter = {};
    if (options?.from) entryDate.gte = options.from;
    if (options?.to) entryDate.lte = options.to;

    const agg = await this.prisma.journalLine.aggregate({
      where: {
        accountId: acc.id,
        ...(options?.ownerId ? { ownerId: options.ownerId } : {}),
        ...(options?.propertyId ? { propertyId: options.propertyId } : {}),
        ...(options?.from || options?.to ? { entry: { entryDate } } : {}),
      },
      _sum: { debit: true, credit: true },
    });

    const d = agg._sum.debit ?? 0;
    const c = agg._sum.credit ?? 0;
    return acc.normalBalance === NormalBalance.DEBIT ? d - c : c - d;
  }

  async getUnpaidStatementsSummary(ownerId?: string | null) {
    const stmts = await this.prisma.ownerStatement.findMany({
      where: {
        status: OwnerStatementStatus.FINALIZED,
        ...(ownerId ? { ownerId } : {}),
      },
      select: {
        id: true,
        netPayout: true,
        payouts: {
          where: { status: 'COMPLETED' },
          select: { amount: true },
        },
      },
    });

    let unpaidTotal = 0;
    for (const s of stmts) {
      const paid = s.payouts.reduce((sum, p) => sum + p.amount, 0);
      unpaidTotal += Math.max(0, s.netPayout - paid);
    }

    return {
      count: stmts.length,
      unpaidTotal,
    };
  }

  async getFinancialCards(fromDate: Date, toDate: Date, propertyId?: string | null) {
    const [ownerFundsPayable, managementFeeIncome, cashBalance, unpaidStatements] =
      await Promise.all([
        this.getAccountBalance(AccountCode.OWNER_FUNDS_PAYABLE, { to: toDate, propertyId }),
        this.getAccountBalance(AccountCode.MANAGEMENT_FEE_INCOME, {
          from: fromDate,
          to: toDate,
          propertyId,
        }),
        this.getAccountBalance(AccountCode.CASH_BANK, { to: toDate, propertyId }),
        this.getUnpaidStatementsSummary(null),
      ]);

    return {
      ownerFundsPayable,
      companyManagementFeeIncome: managementFeeIncome,
      cashBalance,
      unpaidStatementsCount: unpaidStatements.count,
      unpaidStatementsTotal: unpaidStatements.unpaidTotal,
    };
  }

  async getAverageVacancyDays(scope: AnalyticsScope, asOfDate: Date): Promise<number[]> {
    const vacantUnits = await this.prisma.unit.findMany({
      where: { ...this.buildUnitWhere(scope), status: UnitStatus.VACANT },
      select: {
        id: true,
        createdAt: true,
        leases: {
          where: { status: { in: [LeaseStatus.EXPIRED, LeaseStatus.TERMINATED] } },
          select: { endDate: true, terminatedAt: true },
          orderBy: { endDate: 'desc' },
          take: 1,
        },
      },
    });

    return vacantUnits.map((u) => {
      const last = u.leases[0];
      const since = last ? (last.terminatedAt ?? last.endDate) : parseCalendarDate(u.createdAt);
      return Math.max(0, diffDays(since, asOfDate));
    });
  }

  computeEconomicOccupancy(collected: number, potentialBaseRent: number): number | null {
    return computeEconomicOccupancyRate(collected, potentialBaseRent);
  }
}
