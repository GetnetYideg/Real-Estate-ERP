import { ConfigService } from '@nestjs/config';
import { Role, UserStatus } from '@prisma/client';
import { LedgerReconciliationService } from '../accounting/ledger-reconciliation.service';
import { AuthenticatedUser } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { AnalyticsQueriesService } from './analytics-queries.service';
import { DashboardCacheService } from './dashboard-cache.service';
import { DashboardSettingsService } from './dashboard-settings.service';
import { DashboardService } from './dashboard.service';

const admin: AuthenticatedUser = {
  id: 'a-1',
  email: 'a@x.com',
  role: Role.ADMIN,
  status: UserStatus.ACTIVE,
};
const manager: AuthenticatedUser = {
  id: 'm-1',
  email: 'm@x.com',
  role: Role.PROPERTY_MANAGER,
  status: UserStatus.ACTIVE,
};
const owner1: AuthenticatedUser = {
  id: 'o-1',
  email: 'o1@x.com',
  role: Role.OWNER,
  status: UserStatus.ACTIVE,
};
const owner2: AuthenticatedUser = {
  id: 'o-2',
  email: 'o2@x.com',
  role: Role.OWNER,
  status: UserStatus.ACTIVE,
};

describe('DashboardService role isolation & caching', () => {
  const prismaMock = {
    ownerStatement: { findFirst: jest.fn().mockResolvedValue(null) },
    payment: { findMany: jest.fn().mockResolvedValue([]) },
    invoice: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const analyticsMock = {
    resolveScope: jest.fn((u: AuthenticatedUser) =>
      Promise.resolve({
        role: u.role,
        userId: u.id,
        ownerId: u.role === Role.OWNER ? `prof-${u.id}` : null,
        propertyId: null,
      }),
    ),
    getOccupancySnapshot: jest.fn().mockResolvedValue({
      totalUnits: 10,
      occupiedUnits: 8,
      vacantUnits: 2,
      underMaintenanceUnits: 0,
      potentialBaseRent: 1000000,
      physicalOccupancyRate: 80,
    }),
    getRentBilledAndCollected: jest.fn().mockResolvedValue({
      billed: 800000,
      collected: 600000,
      collectionRate: 75,
    }),
    getOverdueSummary: jest.fn().mockResolvedValue({ overdueTotal: 200000, overdueCount: 2 }),
    getOpenWorkOrdersSummary: jest
      .fn()
      .mockResolvedValue({ total: 3, emergencyCount: 1, byPriority: {} }),
    getExpiringLeasesCounts: jest
      .fn()
      .mockResolvedValue({ within30Days: 1, within60Days: 2, within90Days: 3 }),
    getExpensesTotal: jest.fn().mockResolvedValue(50000),
    getUnpaidStatementsSummary: jest.fn().mockResolvedValue({ count: 1, unpaidTotal: 100000 }),
    getFinancialCards: jest.fn().mockResolvedValue({
      ownerFundsPayable: 500000,
      companyManagementFeeIncome: 48000,
      cashBalance: 900000,
      unpaidStatementsCount: 1,
      unpaidStatementsTotal: 100000,
    }),
    computeEconomicOccupancy: jest.fn().mockReturnValue(60),
    buildUnitWhere: jest.fn().mockReturnValue({}),
  };

  let cache: DashboardCacheService;
  let service: DashboardService;

  beforeEach(() => {
    jest.clearAllMocks();
    cache = new DashboardCacheService({ get: () => undefined } as unknown as ConfigService);
    service = new DashboardService(
      prismaMock as unknown as PrismaService,
      analyticsMock as unknown as AnalyticsQueriesService,
      cache,
      { getSettings: jest.fn() } as unknown as DashboardSettingsService,
      { run: jest.fn() } as unknown as LedgerReconciliationService,
      { get: () => ({ timezone: 'UTC' }) } as unknown as ConfigService,
    );
  });

  it('never leaks finance fields to PROPERTY_MANAGER while including them for ADMIN', async () => {
    const adminRes = await service.getSummary({ asOf: '2026-12-28' }, admin);
    const mgrRes = await service.getSummary({ asOf: '2026-12-28' }, manager);

    expect((adminRes.data as Record<string, unknown>).finance).toBeDefined();
    expect((mgrRes.data as Record<string, unknown>).finance).toBeUndefined();
    expect((mgrRes.data as Record<string, unknown>).companyManagementFeeIncome).toBeUndefined();
  });

  it('isolates cached owner summaries across different owners', async () => {
    analyticsMock.getRentBilledAndCollected
      .mockResolvedValueOnce({ billed: 100000, collected: 100000, collectionRate: 100 })
      .mockResolvedValueOnce({ billed: 100000, collected: 100000, collectionRate: 100 })
      .mockResolvedValueOnce({ billed: 900000, collected: 900000, collectionRate: 100 })
      .mockResolvedValueOnce({ billed: 900000, collected: 900000, collectionRate: 100 });

    const r1 = await service.getSummary({ asOf: '2026-12-28' }, owner1);
    const r2 = await service.getSummary({ asOf: '2026-12-28' }, owner2);

    expect((r1.data as Record<string, unknown>).rentCollectedThisMonth).toBe(100000);
    expect((r2.data as Record<string, unknown>).rentCollectedThisMonth).toBe(900000);
  });

  it('zero-fills empty months in trends across year boundaries', async () => {
    const res = await service.getTrends(
      { metric: 'revenue', from: '2026-11', to: '2027-02', interval: 'month' },
      admin,
    );
    const pts = (res.data as { points: Array<{ period: string; value: number }> }).points;
    expect(pts).toEqual([
      { period: '2026-11', value: 0 },
      { period: '2026-12', value: 0 },
      { period: '2027-01', value: 0 },
      { period: '2027-02', value: 0 },
    ]);
  });
});
