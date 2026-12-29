import { lazy, Suspense, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Building2, DollarSign, Wrench } from 'lucide-react';
import { apiRequest } from '@/api/client';
import { ErrorState, PageHeader, TableSkeleton } from '@/components/Feedback';
import { StatusBadge } from '@/components/StatusBadge';
import { Card, KpiCard, Select } from '@/components/ui/primitives';
import { formatMoney, formatPercent } from '@/lib/money';
import { formatDateTime } from '@/lib/dates';

const TrendChart = lazy(() => import('@/components/TrendChart'));

interface StaffSummaryResponse {
  data: {
    occupancy: {
      physicalOccupancyRate: number | null;
      occupiedUnits: number;
      vacantUnits: number;
      totalUnits: number;
    };
    rentCollection: { billed: number; collected: number; collectionRate: number | null };
    overdue: { overdueTotal: number; overdueCount: number };
    openWorkOrders: { total: number; emergencyCount: number };
    expiringLeases: { within30Days: number; within60Days: number; within90Days: number };
    finance?: {
      ownerFundsPayable: number;
      companyManagementFeeIncome: number;
      cashBalance: number;
      unpaidStatementsCount: number;
    };
  };
}

interface TrendsResponse {
  data: { metric: string; points: Array<{ period: string; value: number | null }> };
}

interface AttentionResponse {
  data: Array<{
    type: string;
    severity: string;
    title: string;
    entityType: string;
    entityId: string;
    ageDays: number;
  }>;
}

interface ActivityResponse {
  data: Array<{ id: string; summary: string; createdAt: string }>;
}

export function StaffDashboardPage() {
  const [metric, setMetric] = useState<'revenue' | 'collection_rate' | 'occupancy' | 'maintenance_cost'>('revenue');

  const summary = useQuery({
    queryKey: ['dashboard', 'summary'],
    queryFn: () => apiRequest<StaffSummaryResponse>('/dashboard/summary'),
  });

  const trends = useQuery({
    queryKey: ['dashboard', 'trends', metric],
    queryFn: () =>
      apiRequest<TrendsResponse>(
        `/dashboard/trends?metric=${metric}&from=2026-01&to=2026-12&interval=month`,
      ),
  });

  const attention = useQuery({
    queryKey: ['dashboard', 'attention'],
    queryFn: () => apiRequest<AttentionResponse>('/dashboard/attention'),
  });

  const activity = useQuery({
    queryKey: ['dashboard', 'activity'],
    queryFn: () => apiRequest<ActivityResponse>('/dashboard/activity?limit=10'),
  });

  if (summary.isError) {
    return <ErrorState message="Unable to load dashboard summary." onRetry={() => summary.refetch()} />;
  }

  const d = summary.data?.data;

  return (
    <div className="space-y-6">
      <PageHeader title="Dashboard" description="Live portfolio KPIs and operational alerts" />

      {!d ? (
        <TableSkeleton rows={2} cols={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard
            label="Physical Occupancy"
            value={formatPercent(d.occupancy.physicalOccupancyRate)}
            sublabel={`${d.occupancy.occupiedUnits} occupied / ${d.occupancy.vacantUnits} vacant`}
            icon={<Building2 className="h-4 w-4" />}
            tone="success"
          />
          <KpiCard
            label="Rent Collected (Month)"
            value={formatMoney(d.rentCollection.collected)}
            sublabel={`Billed ${formatMoney(d.rentCollection.billed)} (${formatPercent(d.rentCollection.collectionRate)})`}
            icon={<DollarSign className="h-4 w-4" />}
          />
          <KpiCard
            label="Overdue Total"
            value={formatMoney(d.overdue.overdueTotal)}
            sublabel={`${d.overdue.overdueCount} overdue invoice(s)`}
            icon={<AlertTriangle className="h-4 w-4" />}
            tone={d.overdue.overdueCount > 0 ? 'danger' : 'success'}
          />
          <KpiCard
            label="Open Work Orders"
            value={d.openWorkOrders.total}
            sublabel={`${d.openWorkOrders.emergencyCount} emergency`}
            icon={<Wrench className="h-4 w-4" />}
            tone={d.openWorkOrders.emergencyCount > 0 ? 'warning' : 'default'}
          />
          {d.finance && (
            <>
              <KpiCard
                label="Owner Funds Payable"
                value={formatMoney(d.finance.ownerFundsPayable)}
                sublabel={`${d.finance.unpaidStatementsCount} unpaid finalized statement(s)`}
              />
              <KpiCard
                label="Mgmt Fee Income (Month)"
                value={formatMoney(d.finance.companyManagementFeeIncome)}
                sublabel="Company revenue"
              />
              <KpiCard
                label="Cash / Bank Balance"
                value={formatMoney(d.finance.cashBalance)}
              />
            </>
          )}
          <KpiCard
            label="Expiring Leases (60d)"
            value={d.expiringLeases.within60Days}
            sublabel={`${d.expiringLeases.within30Days} within 30d`}
          />
        </div>
      )}

      <Card className="p-4">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-semibold">Trends (2026)</h2>
          <Select
            aria-label="Trend metric"
            className="w-48"
            value={metric}
            onChange={(e) => setMetric(e.target.value as typeof metric)}
          >
            <option value="revenue">Revenue Collected</option>
            <option value="collection_rate">Collection Rate (%)</option>
            <option value="occupancy">Occupancy (%)</option>
            <option value="maintenance_cost">Maintenance Cost</option>
          </Select>
        </div>
        <Suspense fallback={<div className="h-64 animate-pulse rounded bg-muted" />}>
          <TrendChart metric={metric} points={trends.data?.data.points ?? []} />
        </Suspense>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-3 font-semibold">Needs Attention</h2>
          {(attention.data?.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">No urgent items right now.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {(attention.data?.data ?? []).slice(0, 8).map((item, idx) => (
                <li key={`${item.entityId}-${idx}`} className="flex items-center justify-between gap-2 rounded border px-3 py-2">
                  <span>{item.title}</span>
                  <StatusBadge status={item.severity === 'CRITICAL' ? 'EMERGENCY' : item.severity} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-4">
          <h2 className="mb-3 font-semibold">Recent Activity</h2>
          <ul className="space-y-2 text-sm">
            {(activity.data?.data ?? []).map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2 border-b pb-2 last:border-0">
                <span className="capitalize">{a.summary}</span>
                <span className="text-xs text-muted-foreground whitespace-nowrap">
                  {formatDateTime(a.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
