import { ConfigService } from '@nestjs/config';
import { parseCalendarDate } from '../common/utils/date.util';
import { PrismaService } from '../prisma/prisma.service';
import { BillingReportsService } from './billing-reports.service';

describe('BillingReportsService', () => {
  const prismaMock = {
    invoice: { findMany: jest.fn() },
  };
  const configMock = {
    get: jest.fn(() => ({ timezone: 'UTC' })),
  };

  let service: BillingReportsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new BillingReportsService(
      prismaMock as unknown as PrismaService,
      configMock as unknown as ConfigService,
    );
  });

  it('groups arrears into exact aging buckets with accurate totals', async () => {
    prismaMock.invoice.findMany.mockResolvedValue([
      {
        balance: 100000,
        dueDate: parseCalendarDate('2027-04-05'), // future (current)
        lease: { tenantId: 't-1', tenant: { name: 'Maya' } },
      },
      {
        balance: 50000,
        dueDate: parseCalendarDate('2027-03-20'), // 12 days past due
        lease: { tenantId: 't-1', tenant: { name: 'Maya' } },
      },
      {
        balance: 70000,
        dueDate: parseCalendarDate('2027-02-15'), // 45 days past due
        lease: { tenantId: 't-2', tenant: { name: 'Liam' } },
      },
      {
        balance: 80000,
        dueDate: parseCalendarDate('2027-01-15'), // 76 days past due
        lease: { tenantId: 't-2', tenant: { name: 'Liam' } },
      },
      {
        balance: 90000,
        dueDate: parseCalendarDate('2026-12-01'), // 121 days past due
        lease: { tenantId: 't-2', tenant: { name: 'Liam' } },
      },
    ]);

    const report = await service.getArrearsReport(new Date('2027-04-01T00:00:00Z'));

    expect(report.totals).toEqual({
      current: 100000,
      days1To30: 50000,
      days31To60: 70000,
      days61To90: 80000,
      days90Plus: 90000,
      total: 390000,
    });
    expect(report.tenants).toHaveLength(2);
    expect(report.tenants[0].tenantId).toBe('t-2');
    expect(report.tenants[0].buckets.total).toBe(240000);
  });

  it('calculates overall and per-property collection rates using exact integer rounding', async () => {
    prismaMock.invoice.findMany.mockResolvedValue([
      {
        totalAmount: 100000,
        paidAmount: 100000,
        lease: { unit: { propertyId: 'p-1', property: { name: 'Oakwood' } } },
      },
      {
        totalAmount: 200000,
        paidAmount: 100000,
        lease: { unit: { propertyId: 'p-1', property: { name: 'Oakwood' } } },
      },
      {
        totalAmount: 100000,
        paidAmount: 50000,
        lease: { unit: { propertyId: 'p-2', property: { name: 'Alpine' } } },
      },
    ]);

    const report = await service.getCollectionRateReport('2027-03');

    expect(report.overall).toEqual({
      billed: 400000,
      collected: 250000,
      collectionRate: 62.5,
    });
    expect(report.byProperty).toEqual([
      {
        propertyId: 'p-1',
        propertyName: 'Oakwood',
        billed: 300000,
        collected: 200000,
        collectionRate: 66.67,
      },
      {
        propertyId: 'p-2',
        propertyName: 'Alpine',
        billed: 100000,
        collected: 50000,
        collectionRate: 50,
      },
    ]);
  });
});
