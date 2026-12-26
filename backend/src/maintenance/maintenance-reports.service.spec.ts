import { MaintenanceCategory, WorkOrderPriority, WorkOrderStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MaintenanceReportsService } from './maintenance-reports.service';

describe('MaintenanceReportsService', () => {
  const prismaMock = {
    expense: { findMany: jest.fn() },
    workOrder: { findMany: jest.fn() },
  };

  let service: MaintenanceReportsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new MaintenanceReportsService(prismaMock as unknown as PrismaService);
  });

  it('groups recorded expenses accurately and calculates half-up averages', async () => {
    prismaMock.expense.findMany.mockResolvedValueOnce([
      {
        amount: 20000,
        category: MaintenanceCategory.PLUMBING,
        propertyId: 'p-1',
        unitId: 'u-1',
        property: { name: 'Oakwood' },
        unit: { unitNumber: '101' },
        workOrder: { vendorId: 'v-1', vendor: { name: 'FlowRight' } },
      },
      {
        amount: 10001,
        category: MaintenanceCategory.PLUMBING,
        propertyId: 'p-1',
        unitId: 'u-1',
        property: { name: 'Oakwood' },
        unit: { unitNumber: '101' },
        workOrder: { vendorId: 'v-1', vendor: { name: 'FlowRight' } },
      },
    ]);

    const report = await service.getCostReport({ groupBy: 'category' });
    expect(report.totalCount).toBe(2);
    expect(report.totalCost).toBe(30001);
    expect(report.averageCost).toBe(15001);
    expect(report.groups[0].key).toBe(MaintenanceCategory.PLUMBING);
  });

  it('detects recurring-issue units with 3+ requests in same category within 90 days', async () => {
    const now = new Date('2026-12-26T00:00:00Z');
    const mk = (
      daysAgo: number,
      category: MaintenanceCategory,
      unitId: string,
      status: WorkOrderStatus,
    ) => ({
      status,
      priority: WorkOrderPriority.MEDIUM,
      category,
      unitId,
      propertyId: 'p-1',
      createdAt: new Date(now.getTime() - daysAgo * 86_400_000),
      assignedAt: new Date(now.getTime() - (daysAgo - 1) * 86_400_000),
      completedAt:
        status === WorkOrderStatus.CLOSED
          ? new Date(now.getTime() - (daysAgo - 2) * 86_400_000)
          : null,
      slaEscalatedAt: null,
      scheduleOverdueEscalatedAt: null,
      unit: { unitNumber: '101' },
      property: { name: 'Oakwood' },
    });

    prismaMock.workOrder.findMany.mockResolvedValueOnce([
      mk(10, MaintenanceCategory.PLUMBING, 'u-1', WorkOrderStatus.OPEN),
      mk(30, MaintenanceCategory.PLUMBING, 'u-1', WorkOrderStatus.CLOSED),
      mk(50, MaintenanceCategory.PLUMBING, 'u-1', WorkOrderStatus.CLOSED),
      mk(120, MaintenanceCategory.ELECTRICAL, 'u-1', WorkOrderStatus.CLOSED), // outside 90d
    ]);

    const summary = await service.getSummaryReport(now);
    expect(summary.openTotal).toBe(1);
    expect(summary.averageHoursToAssign).toBe(24);
    expect(summary.averageHoursToComplete).toBe(24);
    expect(summary.recurringIssues).toHaveLength(1);
    expect(summary.recurringIssues[0].count).toBe(3);
  });
});
