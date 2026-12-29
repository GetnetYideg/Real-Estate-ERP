import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/api/client';
import { DataTable, PaginationMeta } from '@/components/DataTable';
import { ErrorState, PageHeader, useToast } from '@/components/Feedback';
import { MoneyInput } from '@/components/MoneyInput';
import { StatusBadge } from '@/components/StatusBadge';
import { Button, Card, Input, Label } from '@/components/ui/primitives';
import { getErrorMessage } from '@/lib/errors';

interface Paginated<T> {
  data: T[];
  meta: PaginationMeta;
}

interface VendorJobRow {
  id: string;
  workOrderNumber: string;
  title: string;
  category: string;
  priority: string;
  status: string;
  unit?: { unitNumber: string; property?: { name: string } };
}

export function VendorJobsPage() {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const [completeTarget, setCompleteTarget] = useState<VendorJobRow | null>(null);
  const [actualCost, setActualCost] = useState(0);
  const [notes, setNotes] = useState('');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['vendor-jobs-me'],
    queryFn: () => apiRequest<Paginated<VendorJobRow>>('/vendors/me/work-orders?limit=50'),
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiRequest(`/work-orders/${id}/status`, { method: 'PATCH', body: { status } }),
    onSuccess: () => {
      pushToast('Job status updated.', 'success');
      void qc.invalidateQueries({ queryKey: ['vendor-jobs-me'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  const completeMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/work-orders/${completeTarget?.id}/complete`, {
        method: 'POST',
        body: { actualCost, completionNotes: notes },
      }),
    onSuccess: () => {
      pushToast('Job marked complete; manager will confirm cost allocation.', 'success');
      setCompleteTarget(null);
      setActualCost(0);
      setNotes('');
      void qc.invalidateQueries({ queryKey: ['vendor-jobs-me'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-4">
      <PageHeader title="Assigned Jobs" description="Start work, submit completion costs, and track status." />

      {completeTarget && (
        <Card className="p-4 border-primary/40 flex flex-wrap items-end gap-3">
          <div>
            <Label htmlFor="v-cost">Completion Cost ({completeTarget.workOrderNumber})</Label>
            <MoneyInput id="v-cost" valueMinor={actualCost} onChangeMinor={setActualCost} />
          </div>
          <div className="flex-1 min-w-[200px]">
            <Label htmlFor="v-notes">Completion Notes</Label>
            <Input id="v-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <Button disabled={completeMutation.isPending} onClick={() => completeMutation.mutate()}>Submit</Button>
          <Button variant="outline" onClick={() => setCompleteTarget(null)}>Cancel</Button>
        </Card>
      )}

      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        rowKey={(r) => r.id}
        columns={[
          { header: 'WO #', key: 'num', render: (r) => <span className="font-mono text-xs">{r.workOrderNumber}</span> },
          { header: 'Title', key: 'title', render: (r) => r.title },
          { header: 'Location', key: 'loc', render: (r) => `${r.unit?.property?.name ?? '—'} / ${r.unit?.unitNumber ?? '—'}` },
          { header: 'Priority', key: 'prio', render: (r) => <StatusBadge status={r.priority} /> },
          { header: 'Status', key: 'status', render: (r) => <StatusBadge status={r.status} /> },
          {
            header: 'Actions',
            key: 'actions',
            render: (r) => (
              <div className="flex gap-1">
                {r.status === 'ASSIGNED' && (
                  <Button size="sm" onClick={() => statusMutation.mutate({ id: r.id, status: 'IN_PROGRESS' })}>
                    Start Job
                  </Button>
                )}
                {r.status === 'IN_PROGRESS' && (
                  <Button size="sm" onClick={() => setCompleteTarget(r)}>
                    Complete
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}
