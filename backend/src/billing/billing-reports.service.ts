import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InvoiceStatus } from '@prisma/client';
import { diffDays, formatCalendarDate, getTodayCalendarDate } from '../common/utils/date.util';
import { roundHalfUpRatio } from '../common/utils/money.util';
import { AppConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';

export interface AgingBuckets {
  current: number;
  days1To30: number;
  days31To60: number;
  days61To90: number;
  days90Plus: number;
  total: number;
}

@Injectable()
export class BillingReportsService {
  private readonly timezone: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {
    const app = this.configService.get<AppConfig['app']>('app');
    this.timezone = app?.timezone ?? 'UTC';
  }

  async getArrearsReport(referenceNow?: Date) {
    const today = getTodayCalendarDate(this.timezone, referenceNow);

    const unpaidInvoices = await this.prisma.invoice.findMany({
      where: {
        status: { not: InvoiceStatus.VOID },
        balance: { gt: 0 },
      },
      select: {
        balance: true,
        dueDate: true,
        lease: {
          select: {
            tenantId: true,
            tenant: { select: { name: true } },
          },
        },
      },
    });

    const totals: AgingBuckets = {
      current: 0,
      days1To30: 0,
      days31To60: 0,
      days61To90: 0,
      days90Plus: 0,
      total: 0,
    };

    const byTenantMap = new Map<
      string,
      { tenantId: string; tenantName: string; buckets: AgingBuckets }
    >();

    for (const inv of unpaidInvoices) {
      const tenantId = inv.lease.tenantId;
      let entry = byTenantMap.get(tenantId);
      if (!entry) {
        entry = {
          tenantId,
          tenantName: inv.lease.tenant.name,
          buckets: {
            current: 0,
            days1To30: 0,
            days31To60: 0,
            days61To90: 0,
            days90Plus: 0,
            total: 0,
          },
        };
        byTenantMap.set(tenantId, entry);
      }

      const daysPastDue = diffDays(inv.dueDate, today);
      const bucket: keyof AgingBuckets =
        daysPastDue <= 0
          ? 'current'
          : daysPastDue <= 30
            ? 'days1To30'
            : daysPastDue <= 60
              ? 'days31To60'
              : daysPastDue <= 90
                ? 'days61To90'
                : 'days90Plus';

      entry.buckets[bucket] += inv.balance;
      entry.buckets.total += inv.balance;
      totals[bucket] += inv.balance;
      totals.total += inv.balance;
    }

    const tenants = Array.from(byTenantMap.values()).sort(
      (a, b) => b.buckets.total - a.buckets.total,
    );

    return {
      asOf: formatCalendarDate(today),
      totals,
      tenants,
    };
  }

  async getCollectionRateReport(monthStr: string) {
    const [yearStr, mStr] = monthStr.split('-');
    const year = Number(yearStr);
    const monthIndex = Number(mStr) - 1;
    const periodStart = new Date(Date.UTC(year, monthIndex, 1));
    const periodEnd = new Date(Date.UTC(year, monthIndex + 1, 0));

    const invoices = await this.prisma.invoice.findMany({
      where: {
        status: { not: InvoiceStatus.VOID },
        dueDate: { gte: periodStart, lte: periodEnd },
      },
      select: {
        totalAmount: true,
        paidAmount: true,
        lease: {
          select: {
            unit: {
              select: {
                propertyId: true,
                property: { select: { name: true } },
              },
            },
          },
        },
      },
    });

    let totalBilled = 0;
    let totalCollected = 0;
    const byPropertyMap = new Map<
      string,
      { propertyId: string; propertyName: string; billed: number; collected: number }
    >();

    for (const inv of invoices) {
      const propertyId = inv.lease.unit.propertyId;
      let prop = byPropertyMap.get(propertyId);
      if (!prop) {
        prop = {
          propertyId,
          propertyName: inv.lease.unit.property.name,
          billed: 0,
          collected: 0,
        };
        byPropertyMap.set(propertyId, prop);
      }

      prop.billed += inv.totalAmount;
      prop.collected += inv.paidAmount;
      totalBilled += inv.totalAmount;
      totalCollected += inv.paidAmount;
    }

    const toRate = (collected: number, billed: number): number =>
      billed === 0 ? 0 : roundHalfUpRatio(collected, 10_000, billed) / 100;

    return {
      month: monthStr,
      overall: {
        billed: totalBilled,
        collected: totalCollected,
        collectionRate: toRate(totalCollected, totalBilled),
      },
      byProperty: Array.from(byPropertyMap.values()).map((p) => ({
        ...p,
        collectionRate: toRate(p.collected, p.billed),
      })),
    };
  }
}
