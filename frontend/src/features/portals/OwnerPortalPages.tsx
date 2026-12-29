import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { apiRequest, downloadFile } from '@/api/client';
import { DataTable, PaginationMeta } from '@/components/DataTable';
import { ErrorState, PageHeader, useToast } from '@/components/Feedback';
import { StatusBadge } from '@/components/StatusBadge';
import { Button, KpiCard } from '@/components/ui/primitives';
import { formatCalendarDate } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { formatMoney, formatPercent } from '@/lib/money';

interface Paginated<T> {
  data: T[];
  meta: PaginationMeta;
}

export function OwnerDashboardPage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['owner-dashboard'],
    queryFn: () =>
      apiRequest<{
        data: {
          occupancyRate?: number | null;
          rentCollectedThisMonth?: number;
          rentCollectedThisYear?: number;
          openWorkOrders?: number;
          expiringLeases?: number;
        };
      }>('/dashboard/summary'),
  });

  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;
  const s = data?.data;

  return (
    <div className="space-y-4">
      <PageHeader title="Owner Dashboard" description="Overview of your properties, income, and statements." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Occupancy Rate" value={isLoading ? '…' : formatPercent(s?.occupancyRate)} />
        <KpiCard label="Rent This Month" value={isLoading ? '…' : formatMoney(s?.rentCollectedThisMonth)} tone="success" />
        <KpiCard label="Rent This Year" value={isLoading ? '…' : formatMoney(s?.rentCollectedThisYear)} />
        <KpiCard label="Open Work Orders" value={isLoading ? '…' : (s?.openWorkOrders ?? 0)} />
      </div>
    </div>
  );
}

export function OwnerPropertiesPage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['owner-properties'],
    queryFn: () => apiRequest<Paginated<{ id: string; name: string; city: string; type: string; isActive: boolean }>>('/properties?limit=50'),
  });
  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;
  return (
    <div className="space-y-4">
      <PageHeader title="My Properties" description="Read-only view of your managed properties." />
      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        rowKey={(r) => r.id}
        columns={[
          { header: 'Name', key: 'name', render: (r) => r.name },
          { header: 'City', key: 'city', render: (r) => r.city },
          { header: 'Type', key: 'type', render: (r) => r.type.replace(/_/g, ' ') },
          { header: 'Status', key: 'status', render: (r) => <StatusBadge status={r.isActive ? 'ACTIVE' : 'DISABLED'} /> },
        ]}
      />
    </div>
  );
}

export function OwnerWorkOrdersPage() {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['owner-work-orders'],
    queryFn: () =>
      apiRequest<
        Paginated<{
          id: string;
          workOrderNumber: string;
          title: string;
          priority: string;
          status: string;
          estimatedCost?: number | null;
        }>
      >('/owners/me/work-orders?limit=50'),
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/work-orders/${id}/approve`, { method: 'POST' }),
    onSuccess: () => {
      pushToast('Work order approved.', 'success');
      void qc.invalidateQueries({ queryKey: ['owner-work-orders'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;
  return (
    <div className="space-y-4">
      <PageHeader title="Work Orders" description="Review maintenance jobs and approve over-threshold quotes." />
      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        rowKey={(r) => r.id}
        columns={[
          { header: 'WO #', key: 'num', render: (r) => <span className="font-mono text-xs">{r.workOrderNumber}</span> },
          { header: 'Title', key: 'title', render: (r) => r.title },
          { header: 'Estimate', key: 'est', render: (r) => formatMoney(r.estimatedCost) },
          { header: 'Priority', key: 'priority', render: (r) => <StatusBadge status={r.priority} /> },
          { header: 'Status', key: 'status', render: (r) => <StatusBadge status={r.status} /> },
          {
            header: 'Action',
            key: 'action',
            render: (r) =>
              r.status === 'ASSIGNED' ? (
                <Button size="sm" onClick={() => approveMutation.mutate(r.id)}>
                  Approve
                </Button>
              ) : null,
          },
        ]}
      />
    </div>
  );
}

export function OwnerStatementsPage() {
  const { pushToast } = useToast();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['owner-statements-me'],
    queryFn: () =>
      apiRequest<
        Paginated<{
          id: string;
          statementNumber: string;
          periodStart: string;
          periodEnd: string;
          grossRent: number;
          managementFee: number;
          netPayout: number;
          status: string;
        }>
      >('/owners/me/statements?limit=50'),
  });
  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;
  return (
    <div className="space-y-4">
      <PageHeader title="Owner Statements" description="Finalized and paid monthly statements." />
      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        rowKey={(r) => r.id}
        columns={[
          { header: 'Statement #', key: 'num', render: (r) => <span className="font-mono text-xs">{r.statementNumber}</span> },
          { header: 'Period', key: 'period', render: (r) => `${formatCalendarDate(r.periodStart)} – ${formatCalendarDate(r.periodEnd)}` },
          { header: 'Gross Rent', key: 'gross', render: (r) => formatMoney(r.grossRent) },
          { header: 'Mgmt Fee', key: 'fee', render: (r) => formatMoney(r.managementFee) },
          { header: 'Net Payout', key: 'net', render: (r) => formatMoney(r.netPayout) },
          { header: 'Status', key: 'status', render: (r) => <StatusBadge status={r.status} /> },
          {
            header: 'PDF',
            key: 'pdf',
            render: (r) => (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  void downloadFile(`/owners/me/statements/${r.id}/pdf`, `${r.statementNumber}.pdf`).catch((e) =>
                    pushToast(getErrorMessage(e), 'error'),
                  )
                }
              >
                <Download className="h-3.5 w-3.5" /> PDF
              </Button>
            ),
          },
        ]}
      />
    </div>
  );
}

export function OwnerPayoutsPage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['owner-payouts-me'],
    queryFn: () =>
      apiRequest<
        Paginated<{ id: string; payoutNumber: string; amount: number; method: string; paidAt: string; status: string }>
      >('/owners/me/payouts?limit=50'),
  });
  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;
  return (
    <div className="space-y-4">
      <PageHeader title="Payout History" description="Completed and reversed payouts to your account." />
      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        rowKey={(r) => r.id}
        columns={[
          { header: 'Payout #', key: 'num', render: (r) => <span className="font-mono text-xs">{r.payoutNumber}</span> },
          { header: 'Date', key: 'date', render: (r) => formatCalendarDate(r.paidAt) },
          { header: 'Method', key: 'method', render: (r) => r.method.replace(/_/g, ' ') },
          { header: 'Amount', key: 'amt', render: (r) => formatMoney(r.amount) },
          { header: 'Status', key: 'status', render: (r) => <StatusBadge status={r.status} /> },
        ]}
      />
    </div>
  );
}
