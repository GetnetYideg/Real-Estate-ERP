import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CostBorneBy,
  ExpenseStatus,
  InvoiceStatus,
  InvoiceType,
  LeaseStatus,
  OwnerStatementStatus,
  PaymentStatus,
  Role,
  UnitStatus,
  WorkOrderPriority,
  WorkOrderStatus,
} from '@prisma/client';
import { LedgerReconciliationService } from '../accounting/ledger-reconciliation.service';
import { AuthenticatedUser, buildPaginatedResponse } from '../common';
import {
  addDays,
  diffDays,
  formatCalendarDate,
  getTodayCalendarDate,
  parseCalendarDate,
} from '../common/utils/date.util';
import { AppConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { AnalyticsQueriesService } from './analytics-queries.service';
import { DashboardCacheService } from './dashboard-cache.service';
import { DashboardSettingsService } from './dashboard-settings.service';
import {
  DashboardPropertiesQueryDto,
  DashboardSummaryQueryDto,
  DashboardTrendsQueryDto,
} from './dto/reports.dto';
import {
  buildMonthRangeKeys,
  computeCollectionRate,
  computeNoi,
  computePhysicalOccupancyRate,
} from './kpi-definitions';

@Injectable()
export class DashboardService {
  private readonly timezone: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly analytics: AnalyticsQueriesService,
    private readonly cache: DashboardCacheService,
    private readonly settingsService: DashboardSettingsService,
    private readonly reconciliationService: LedgerReconciliationService,
    private readonly configService: ConfigService,
  ) {
    const app = this.configService.get<AppConfig['app']>('app');
    this.timezone = app?.timezone ?? 'UTC';
  }

  async getSummary(query: DashboardSummaryQueryDto, requester: AuthenticatedUser) {
    if (requester.role === Role.APPLICANT) {
      throw new ForbiddenException('Applicants do not have access to dashboard analytics.');
    }

    const asOfDate = query.asOf
      ? parseCalendarDate(query.asOf)
      : getTodayCalendarDate(this.timezone);
    const asOfStr = formatCalendarDate(asOfDate);
    const monthStart = new Date(Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth() + 1, 0));

    const scope =
      requester.role === Role.TENANT || requester.role === Role.VENDOR
        ? { role: requester.role, userId: requester.id, ownerId: null, propertyId: null }
        : await this.analytics.resolveScope(requester, query.propertyId);

    const cacheKey = this.cache.buildScopedKey({
      endpoint: 'dashboard.summary',
      role: scope.role,
      userId: scope.userId,
      ownerId: scope.ownerId,
      propertyId: scope.propertyId,
      asOf: asOfStr,
    });
    const cached = this.cache.get<Record<string, unknown>>(cacheKey);
    if (cached) {
      return cached;
    }

    let data: Record<string, unknown>;

    switch (requester.role) {
      case Role.ADMIN:
      case Role.ACCOUNTANT:
        data = await this.buildStaffSummary(scope, monthStart, monthEnd, asOfDate, true);
        break;
      case Role.PROPERTY_MANAGER:
        // Strictly operational cards only — NEVER include company income or ledger balances.
        data = await this.buildStaffSummary(scope, monthStart, monthEnd, asOfDate, false);
        break;
      case Role.OWNER:
        data = await this.buildOwnerSummary(scope, monthStart, monthEnd, asOfDate);
        break;
      case Role.TENANT:
        data = await this.buildTenantSummary(requester.id, asOfDate);
        break;
      case Role.VENDOR:
        data = await this.buildVendorSummary(requester.id);
        break;
      default:
        throw new ForbiddenException('Role does not have a dashboard summary.');
    }

    const response = {
      data,
      meta: {
        from: formatCalendarDate(monthStart),
        to: formatCalendarDate(monthEnd),
        asOf: asOfStr,
        generatedAt: new Date().toISOString(),
        scope,
      },
    };

    this.cache.set(cacheKey, response);
    return response;
  }

  async getTrends(query: DashboardTrendsQueryDto, requester: AuthenticatedUser) {
    const scope = await this.analytics.resolveScope(requester, query.propertyId);
    const months = buildMonthRangeKeys(query.from, query.to);
    if (months.length === 0) {
      throw new BadRequestException('Invalid month range: to must be on or after from.');
    }
    if (months.length > 36) {
      throw new BadRequestException('Trend range cannot exceed 36 months.');
    }

    const cacheKey = this.cache.buildScopedKey({
      endpoint: 'dashboard.trends',
      role: scope.role,
      userId: scope.userId,
      ownerId: scope.ownerId,
      propertyId: scope.propertyId,
      metric: query.metric,
      from: query.from,
      to: query.to,
    });
    const cached = this.cache.get<Record<string, unknown>>(cacheKey);
    if (cached) return cached;

    const fromDate = parseCalendarDate(`${months[0]}-01`);
    const [endY, endM] = months[months.length - 1].split('-').map(Number);
    const toDate = new Date(Date.UTC(endY, endM, 0));

    const points: Array<{ period: string; value: number | null; secondaryValue?: number | null }> =
      [];

    if (
      query.metric === 'revenue' ||
      query.metric === 'billed' ||
      query.metric === 'collection_rate'
    ) {
      const unitFilter = this.analytics.buildUnitWhere(scope);
      const [payments, invoices] = await Promise.all([
        this.prisma.payment.findMany({
          where: {
            status: PaymentStatus.COMPLETED,
            paidAt: { gte: fromDate, lte: toDate },
            invoice: { type: InvoiceType.RENT, lease: { unit: unitFilter } },
          },
          select: { paidAt: true, amount: true },
        }),
        this.prisma.invoice.findMany({
          where: {
            status: { not: InvoiceStatus.VOID },
            type: InvoiceType.RENT,
            issueDate: { gte: fromDate, lte: toDate },
            lease: { unit: unitFilter },
          },
          select: { issueDate: true, totalAmount: true },
        }),
      ]);

      const payByMonth = new Map<string, number>();
      for (const p of payments) {
        const k = formatCalendarDate(p.paidAt).slice(0, 7);
        payByMonth.set(k, (payByMonth.get(k) ?? 0) + p.amount);
      }
      const invByMonth = new Map<string, number>();
      for (const i of invoices) {
        const k = formatCalendarDate(i.issueDate).slice(0, 7);
        invByMonth.set(k, (invByMonth.get(k) ?? 0) + i.totalAmount);
      }

      for (const m of months) {
        const col = payByMonth.get(m) ?? 0;
        const bil = invByMonth.get(m) ?? 0;
        if (query.metric === 'revenue') points.push({ period: m, value: col });
        else if (query.metric === 'billed') points.push({ period: m, value: bil });
        else points.push({ period: m, value: computeCollectionRate(col, bil) });
      }
    } else if (query.metric === 'maintenance_cost' || query.metric === 'expenses') {
      const exps = await this.prisma.expense.findMany({
        where: {
          status: ExpenseStatus.RECORDED,
          expenseDate: { gte: fromDate, lte: toDate },
          property: this.analytics.buildPropertyWhere(scope),
        },
        select: { expenseDate: true, amount: true },
      });
      const byMonth = new Map<string, number>();
      for (const e of exps) {
        const k = formatCalendarDate(e.expenseDate).slice(0, 7);
        byMonth.set(k, (byMonth.get(k) ?? 0) + e.amount);
      }
      for (const m of months) points.push({ period: m, value: byMonth.get(m) ?? 0 });
    } else if (query.metric === 'occupancy') {
      const occ = await this.analytics.getOccupancySnapshot(scope);
      const leasable = occ.totalUnits - occ.underMaintenanceUnits;
      const leases = await this.prisma.lease.findMany({
        where: {
          status: {
            in: [
              LeaseStatus.ACTIVE,
              LeaseStatus.EXPIRING,
              LeaseStatus.EXPIRED,
              LeaseStatus.TERMINATED,
            ],
          },
          startDate: { lte: toDate },
          endDate: { gte: fromDate },
          unit: this.analytics.buildUnitWhere(scope),
        },
        select: { unitId: true, startDate: true, endDate: true, terminatedAt: true },
      });

      for (const m of months) {
        const [my, mm] = m.split('-').map(Number);
        const ms = new Date(Date.UTC(my, mm - 1, 1));
        const me = new Date(Date.UTC(my, mm, 0));
        const activeUnitIds = new Set<string>();
        for (const l of leases) {
          const effEnd = l.terminatedAt ?? l.endDate;
          if (l.startDate.getTime() <= me.getTime() && effEnd.getTime() >= ms.getTime()) {
            activeUnitIds.add(l.unitId);
          }
        }
        points.push({
          period: m,
          value: computePhysicalOccupancyRate(activeUnitIds.size, leasable, 0),
        });
      }
    } else {
      // leases: new vs ended
      const leases = await this.prisma.lease.findMany({
        where: {
          OR: [
            { startDate: { gte: fromDate, lte: toDate } },
            { endDate: { gte: fromDate, lte: toDate } },
          ],
          unit: this.analytics.buildUnitWhere(scope),
        },
        select: { startDate: true, endDate: true },
      });
      const started = new Map<string, number>();
      const ended = new Map<string, number>();
      for (const l of leases) {
        const sk = formatCalendarDate(l.startDate).slice(0, 7);
        const ek = formatCalendarDate(l.endDate).slice(0, 7);
        started.set(sk, (started.get(sk) ?? 0) + 1);
        ended.set(ek, (ended.get(ek) ?? 0) + 1);
      }
      for (const m of months) {
        points.push({
          period: m,
          value: started.get(m) ?? 0,
          secondaryValue: ended.get(m) ?? 0,
        });
      }
    }

    const response = {
      data: { metric: query.metric, interval: 'month', points },
      meta: {
        from: formatCalendarDate(fromDate),
        to: formatCalendarDate(toDate),
        asOf: formatCalendarDate(toDate),
        generatedAt: new Date().toISOString(),
        scope,
      },
    };
    this.cache.set(cacheKey, response);
    return response;
  }

  async getAttentionList(asOfInput: string | undefined, requester: AuthenticatedUser) {
    const asOfDate = asOfInput ? parseCalendarDate(asOfInput) : getTodayCalendarDate(this.timezone);
    const settings = await this.settingsService.getSettings();
    const overdueCutoff = addDays(asOfDate, -settings.overdueDaysThreshold);

    const items: Array<{
      type: string;
      severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
      title: string;
      entityType: string;
      entityId: string;
      ageDays: number;
    }> = [];

    const [overdueInvoices, expiringLeases, urgentWos, draftStmts, finalizedUnpaid, vacantUnits] =
      await Promise.all([
        this.prisma.invoice.findMany({
          where: {
            status: { not: InvoiceStatus.VOID },
            balance: { gt: 0 },
            dueDate: { lt: overdueCutoff },
          },
          select: { id: true, invoiceNumber: true, dueDate: true, balance: true },
          take: 50,
          orderBy: { dueDate: 'asc' },
        }),
        this.prisma.lease.findMany({
          where: {
            status: { in: [LeaseStatus.ACTIVE, LeaseStatus.EXPIRING] },
            endDate: { gte: asOfDate, lte: addDays(asOfDate, 60) },
            renewals: { none: { status: LeaseStatus.DRAFT } },
          },
          select: { id: true, endDate: true, unit: { select: { unitNumber: true } } },
          take: 50,
        }),
        this.prisma.workOrder.findMany({
          where: {
            status: {
              in: [WorkOrderStatus.OPEN, WorkOrderStatus.ASSIGNED, WorkOrderStatus.IN_PROGRESS],
            },
            OR: [
              { priority: WorkOrderPriority.EMERGENCY },
              { slaEscalatedAt: { not: null } },
              { scheduleOverdueEscalatedAt: { not: null } },
            ],
          },
          select: { id: true, workOrderNumber: true, title: true, priority: true, createdAt: true },
          take: 50,
        }),
        this.prisma.ownerStatement.findMany({
          where: { status: OwnerStatementStatus.DRAFT },
          select: { id: true, statementNumber: true, createdAt: true },
          take: 25,
        }),
        this.prisma.ownerStatement.findMany({
          where: { status: OwnerStatementStatus.FINALIZED },
          select: { id: true, statementNumber: true, finalizedAt: true },
          take: 25,
        }),
        this.prisma.unit.findMany({
          where: { status: UnitStatus.VACANT, deletedAt: null },
          select: {
            id: true,
            unitNumber: true,
            createdAt: true,
            leases: {
              where: { status: { in: [LeaseStatus.EXPIRED, LeaseStatus.TERMINATED] } },
              select: { endDate: true, terminatedAt: true },
              orderBy: { endDate: 'desc' },
              take: 1,
            },
          },
          take: 50,
        }),
      ]);

    for (const inv of overdueInvoices) {
      items.push({
        type: 'OVERDUE_INVOICE',
        severity: 'HIGH',
        title: `Invoice ${inv.invoiceNumber} overdue`,
        entityType: 'Invoice',
        entityId: inv.id,
        ageDays: diffDays(inv.dueDate, asOfDate),
      });
    }
    for (const lease of expiringLeases) {
      items.push({
        type: 'EXPIRING_LEASE_NO_RENEWAL',
        severity: 'MEDIUM',
        title: `Lease on unit ${lease.unit.unitNumber} expiring with no renewal draft`,
        entityType: 'Lease',
        entityId: lease.id,
        ageDays: Math.max(0, 60 - diffDays(asOfDate, lease.endDate)),
      });
    }
    for (const wo of urgentWos) {
      items.push({
        type:
          wo.priority === WorkOrderPriority.EMERGENCY
            ? 'EMERGENCY_WORK_ORDER'
            : 'SLA_BREACHED_WORK_ORDER',
        severity: wo.priority === WorkOrderPriority.EMERGENCY ? 'CRITICAL' : 'HIGH',
        title: `Work order ${wo.workOrderNumber}: ${wo.title}`,
        entityType: 'WorkOrder',
        entityId: wo.id,
        ageDays: Math.max(0, diffDays(parseCalendarDate(wo.createdAt), asOfDate)),
      });
    }
    for (const st of draftStmts) {
      items.push({
        type: 'DRAFT_STATEMENT',
        severity: 'LOW',
        title: `DRAFT statement ${st.statementNumber} awaiting finalization`,
        entityType: 'OwnerStatement',
        entityId: st.id,
        ageDays: Math.max(0, diffDays(parseCalendarDate(st.createdAt), asOfDate)),
      });
    }
    for (const st of finalizedUnpaid) {
      const ref = st.finalizedAt ? parseCalendarDate(st.finalizedAt) : asOfDate;
      items.push({
        type: 'UNPAID_STATEMENT',
        severity: 'MEDIUM',
        title: `FINALIZED statement ${st.statementNumber} awaiting payout`,
        entityType: 'OwnerStatement',
        entityId: st.id,
        ageDays: Math.max(0, diffDays(ref, asOfDate)),
      });
    }
    for (const u of vacantUnits) {
      const since = u.leases[0]
        ? (u.leases[0].terminatedAt ?? u.leases[0].endDate)
        : parseCalendarDate(u.createdAt);
      const age = diffDays(since, asOfDate);
      if (age >= settings.vacancyDaysThreshold) {
        items.push({
          type: 'LONG_VACANT_UNIT',
          severity: 'MEDIUM',
          title: `Unit ${u.unitNumber} vacant for ${age} days`,
          entityType: 'Unit',
          entityId: u.id,
          ageDays: age,
        });
      }
    }

    if (requester.role === Role.ADMIN || requester.role === Role.ACCOUNTANT) {
      const recon = await this.reconciliationService.run(asOfDate, 'check');
      if (recon.hasIssues) {
        items.push({
          type: 'LEDGER_RECONCILIATION_MISMATCH',
          severity: 'CRITICAL',
          title: 'Ledger reconciliation mismatch detected',
          entityType: 'Ledger',
          entityId: recon.runDate,
          ageDays: 0,
        });
      }
    }

    const severityRank = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    items.sort(
      (a, b) => severityRank[a.severity] - severityRank[b.severity] || b.ageDays - a.ageDays,
    );

    return {
      data: items,
      meta: {
        from: null,
        to: null,
        asOf: formatCalendarDate(asOfDate),
        generatedAt: new Date().toISOString(),
        scope: { role: requester.role, userId: requester.id },
      },
    };
  }

  async getPropertiesComparison(query: DashboardPropertiesQueryDto, requester: AuthenticatedUser) {
    const scope = await this.analytics.resolveScope(requester);
    const asOfDate = query.asOf
      ? parseCalendarDate(query.asOf)
      : getTodayCalendarDate(this.timezone);
    const monthStart = new Date(Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth() + 1, 0));

    const properties = await this.prisma.property.findMany({
      where: this.analytics.buildPropertyWhere(scope),
      select: {
        id: true,
        name: true,
        city: true,
        ownerId: true,
        units: {
          where: { deletedAt: null },
          select: { status: true },
        },
      },
    });

    const propIds = properties.map((p) => p.id);
    const [payments, unpaidInvs, expenses] = await Promise.all([
      this.prisma.payment.findMany({
        where: {
          status: PaymentStatus.COMPLETED,
          paidAt: { gte: monthStart, lte: monthEnd },
          invoice: { type: InvoiceType.RENT, lease: { unit: { propertyId: { in: propIds } } } },
        },
        select: {
          amount: true,
          invoice: { select: { lease: { select: { unit: { select: { propertyId: true } } } } } },
        },
      }),
      this.prisma.invoice.findMany({
        where: {
          status: { not: InvoiceStatus.VOID },
          balance: { gt: 0 },
          dueDate: { lt: asOfDate },
          lease: { unit: { propertyId: { in: propIds } } },
        },
        select: { balance: true, lease: { select: { unit: { select: { propertyId: true } } } } },
      }),
      this.prisma.expense.findMany({
        where: {
          status: ExpenseStatus.RECORDED,
          expenseDate: { gte: monthStart, lte: monthEnd },
          propertyId: { in: propIds },
        },
        select: { propertyId: true, amount: true, costBorneBy: true },
      }),
    ]);

    const rentMap = new Map<string, number>();
    for (const p of payments) {
      const pid = p.invoice.lease.unit.propertyId;
      rentMap.set(pid, (rentMap.get(pid) ?? 0) + p.amount);
    }
    const arrearsMap = new Map<string, number>();
    for (const i of unpaidInvs) {
      const pid = i.lease.unit.propertyId;
      arrearsMap.set(pid, (arrearsMap.get(pid) ?? 0) + i.balance);
    }
    const maintMap = new Map<string, number>();
    const ownerExpMap = new Map<string, number>();
    for (const e of expenses) {
      maintMap.set(e.propertyId, (maintMap.get(e.propertyId) ?? 0) + e.amount);
      if (e.costBorneBy === CostBorneBy.OWNER) {
        ownerExpMap.set(e.propertyId, (ownerExpMap.get(e.propertyId) ?? 0) + e.amount);
      }
    }

    const rows = properties.map((prop) => {
      const total = prop.units.length;
      const occupied = prop.units.filter((u) => u.status === UnitStatus.OCCUPIED).length;
      const maint = prop.units.filter((u) => u.status === UnitStatus.UNDER_MAINTENANCE).length;
      const rentCollected = rentMap.get(prop.id) ?? 0;
      const ownerExp = ownerExpMap.get(prop.id) ?? 0;
      return {
        propertyId: prop.id,
        name: prop.name,
        city: prop.city,
        occupancyRate: computePhysicalOccupancyRate(occupied, total, maint),
        rentCollected,
        arrears: arrearsMap.get(prop.id) ?? 0,
        maintenanceCost: maintMap.get(prop.id) ?? 0,
        noi: computeNoi(rentCollected, ownerExp),
      };
    });

    const dir = query.sortOrder === 'desc' ? -1 : 1;
    rows.sort((a, b) => {
      const av = a[query.sortBy] ?? 0;
      const bv = b[query.sortBy] ?? 0;
      if (typeof av === 'string' && typeof bv === 'string') return av.localeCompare(bv) * dir;
      return (Number(av) - Number(bv)) * dir;
    });

    const skip = (query.page - 1) * query.limit;
    return {
      ...buildPaginatedResponse(
        rows.slice(skip, skip + query.limit),
        rows.length,
        query.page,
        query.limit,
      ),
      metaExtra: {
        from: formatCalendarDate(monthStart),
        to: formatCalendarDate(monthEnd),
        asOf: formatCalendarDate(asOfDate),
        generatedAt: new Date().toISOString(),
        scope,
      },
    };
  }

  async getActivityFeed(requester: AuthenticatedUser, limit = 30) {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    const isStaff =
      requester.role === Role.ADMIN ||
      requester.role === Role.ACCOUNTANT ||
      requester.role === Role.PROPERTY_MANAGER;

    const logs = await this.prisma.auditLog.findMany({
      where: isStaff
        ? undefined
        : {
            OR: [
              { userId: requester.id },
              ...(requester.role === Role.OWNER
                ? [{ entity: { in: ['OwnerStatement', 'Payout', 'Property', 'WorkOrder'] } }]
                : []),
            ],
          },
      select: {
        id: true,
        action: true,
        entity: true,
        entityId: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: safeLimit,
    });

    const humanize = (action: string, entity: string) =>
      `${action.replace(/_/g, ' ').toLowerCase()} (${entity})`;

    return {
      data: logs.map((l) => ({
        id: l.id,
        action: l.action,
        entityType: l.entity,
        entityId: l.entityId,
        summary: humanize(l.action, l.entity),
        createdAt: l.createdAt.toISOString(),
      })),
      meta: {
        from: null,
        to: null,
        asOf: formatCalendarDate(getTodayCalendarDate(this.timezone)),
        generatedAt: new Date().toISOString(),
        scope: { role: requester.role, userId: requester.id },
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Role-specific summary builders (strictly no leaked fields across roles)
  // ---------------------------------------------------------------------------

  private async buildStaffSummary(
    scope: { role: Role; userId: string; ownerId: string | null; propertyId: string | null },
    monthStart: Date,
    monthEnd: Date,
    asOfDate: Date,
    includeFinance: boolean,
  ): Promise<Record<string, unknown>> {
    const [occ, billing, overdue, workOrders, expiring] = await Promise.all([
      this.analytics.getOccupancySnapshot(scope),
      this.analytics.getRentBilledAndCollected(scope, monthStart, monthEnd),
      this.analytics.getOverdueSummary(scope, asOfDate),
      this.analytics.getOpenWorkOrdersSummary(scope),
      this.analytics.getExpiringLeasesCounts(scope, asOfDate),
    ]);

    const base: Record<string, unknown> = {
      occupancy: {
        physicalOccupancyRate: occ.physicalOccupancyRate,
        economicOccupancyRate: this.analytics.computeEconomicOccupancy(
          billing.collected,
          occ.potentialBaseRent,
        ),
        occupiedUnits: occ.occupiedUnits,
        vacantUnits: occ.vacantUnits,
        underMaintenanceUnits: occ.underMaintenanceUnits,
        totalUnits: occ.totalUnits,
      },
      rentCollection: {
        billed: billing.billed,
        collected: billing.collected,
        collectionRate: billing.collectionRate,
      },
      overdue,
      openWorkOrders: workOrders,
      expiringLeases: expiring,
    };

    if (includeFinance) {
      base.finance = await this.analytics.getFinancialCards(monthStart, monthEnd, scope.propertyId);
    }

    return base;
  }

  private async buildOwnerSummary(
    scope: { role: Role; userId: string; ownerId: string | null; propertyId: string | null },
    monthStart: Date,
    monthEnd: Date,
    asOfDate: Date,
  ): Promise<Record<string, unknown>> {
    const yearStart = new Date(Date.UTC(asOfDate.getUTCFullYear(), 0, 1));
    const [
      occ,
      monthBilling,
      ytdBilling,
      monthOwnerExpenses,
      workOrders,
      expiring,
      latestStmt,
      unpaid,
    ] = await Promise.all([
      this.analytics.getOccupancySnapshot(scope),
      this.analytics.getRentBilledAndCollected(scope, monthStart, monthEnd),
      this.analytics.getRentBilledAndCollected(scope, yearStart, monthEnd),
      this.analytics.getExpensesTotal(scope, monthStart, monthEnd, CostBorneBy.OWNER),
      this.analytics.getOpenWorkOrdersSummary(scope),
      this.analytics.getExpiringLeasesCounts(scope, asOfDate),
      this.prisma.ownerStatement.findFirst({
        where: {
          ownerId: scope.ownerId!,
          status: { in: [OwnerStatementStatus.FINALIZED, OwnerStatementStatus.PAID] },
        },
        orderBy: { periodEnd: 'desc' },
        select: {
          id: true,
          statementNumber: true,
          periodStart: true,
          periodEnd: true,
          status: true,
          netPayout: true,
        },
      }),
      this.analytics.getUnpaidStatementsSummary(scope.ownerId),
    ]);

    return {
      occupancy: {
        physicalOccupancyRate: occ.physicalOccupancyRate,
        occupiedUnits: occ.occupiedUnits,
        vacantUnits: occ.vacantUnits,
        totalUnits: occ.totalUnits,
      },
      rentCollectedThisMonth: monthBilling.collected,
      rentCollectedThisYear: ytdBilling.collected,
      ownerExpensesThisMonth: monthOwnerExpenses,
      latestStatement: latestStmt,
      nextUnpaidPayout: unpaid.unpaidTotal,
      openWorkOrders: workOrders,
      expiringLeases: expiring,
    };
  }

  private async buildTenantSummary(
    userId: string,
    asOfDate: Date,
  ): Promise<Record<string, unknown>> {
    const tenant = await this.prisma.tenant.findFirst({
      where: { userId, deletedAt: null },
      select: { id: true },
    });
    if (!tenant) {
      throw new ForbiddenException('Tenant profile not found.');
    }

    const [lease, unpaidAgg, credits, nextInv, openRequests] = await Promise.all([
      this.prisma.lease.findFirst({
        where: { tenantId: tenant.id, status: { in: [LeaseStatus.ACTIVE, LeaseStatus.EXPIRING] } },
        select: {
          id: true,
          startDate: true,
          endDate: true,
          rentAmount: true,
          status: true,
          unit: { select: { unitNumber: true, property: { select: { name: true } } } },
        },
        orderBy: { startDate: 'desc' },
      }),
      this.prisma.invoice.aggregate({
        where: {
          lease: { tenantId: tenant.id },
          status: { not: InvoiceStatus.VOID },
          balance: { gt: 0 },
        },
        _sum: { balance: true },
      }),
      this.prisma.tenantCredit.findMany({
        where: { tenantId: tenant.id, revokedAt: null },
        select: { amount: true, usedAmount: true },
      }),
      this.prisma.invoice.findFirst({
        where: {
          lease: { tenantId: tenant.id },
          status: { not: InvoiceStatus.VOID },
          balance: { gt: 0 },
          dueDate: { gte: asOfDate },
        },
        orderBy: { dueDate: 'asc' },
        select: { dueDate: true, balance: true, invoiceNumber: true },
      }),
      this.prisma.workOrder.count({
        where: {
          tenantId: tenant.id,
          status: {
            in: [WorkOrderStatus.OPEN, WorkOrderStatus.ASSIGNED, WorkOrderStatus.IN_PROGRESS],
          },
        },
      }),
    ]);

    const availableCredit = credits.reduce((s, c) => s + (c.amount - c.usedAmount), 0);

    return {
      currentLease: lease,
      currentBalance: unpaidAgg._sum.balance ?? 0,
      availableCredit,
      nextDueInvoice: nextInv,
      openMaintenanceRequests: openRequests,
    };
  }

  private async buildVendorSummary(userId: string): Promise<Record<string, unknown>> {
    const vendor = await this.prisma.vendor.findFirst({
      where: { userId, deletedAt: null },
      select: { id: true, name: true, averageRating: true, ratingCount: true },
    });
    if (!vendor) {
      throw new ForbiddenException('Vendor profile not found.');
    }

    const [grouped, upcoming] = await Promise.all([
      this.prisma.workOrder.groupBy({
        by: ['status'],
        where: { vendorId: vendor.id },
        _count: { id: true },
      }),
      this.prisma.workOrder.findMany({
        where: {
          vendorId: vendor.id,
          status: WorkOrderStatus.ASSIGNED,
          scheduledFor: { not: null },
        },
        select: {
          id: true,
          workOrderNumber: true,
          title: true,
          scheduledFor: true,
          priority: true,
        },
        orderBy: { scheduledFor: 'asc' },
        take: 10,
      }),
    ]);

    const jobsByStatus: Record<WorkOrderStatus, number> = {
      OPEN: 0,
      ASSIGNED: 0,
      IN_PROGRESS: 0,
      COMPLETED: 0,
      CLOSED: 0,
      CANCELLED: 0,
    };
    for (const g of grouped) jobsByStatus[g.status] = g._count.id;

    return {
      vendorName: vendor.name,
      jobsByStatus,
      upcomingScheduledJobs: upcoming,
      averageRating: vendor.averageRating ? Number(vendor.averageRating) : null,
      ratingCount: vendor.ratingCount,
    };
  }
}
