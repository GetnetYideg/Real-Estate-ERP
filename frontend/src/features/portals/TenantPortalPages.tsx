import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { apiRequest, downloadFile } from '@/api/client';
import { DataTable, PaginationMeta } from '@/components/DataTable';
import { ErrorState, PageHeader, useToast } from '@/components/Feedback';
import { StatusBadge } from '@/components/StatusBadge';
import { Button, Card, Input, KpiCard, Label, Select, Textarea } from '@/components/ui/primitives';
import { formatCalendarDate } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { formatMoney } from '@/lib/money';

interface Paginated<T> {
  data: T[];
  meta: PaginationMeta;
}

export function TenantHomePage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['tenant-dashboard'],
    queryFn: () =>
      apiRequest<{
        data: {
          currentBalance?: number;
          availableCredit?: number;
          openRequests?: number;
          nextDueDate?: string | null;
        };
      }>('/dashboard/summary'),
  });
  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;
  const s = data?.data;
  return (
    <div className="space-y-4">
      <PageHeader title="Tenant Home" description="Your balance, lease snapshot, and open maintenance requests." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Balance Due" value={isLoading ? '…' : formatMoney(s?.currentBalance ?? 0)} tone={(s?.currentBalance ?? 0) > 0 ? 'warning' : 'success'} />
        <KpiCard label="Available Credit" value={isLoading ? '…' : formatMoney(s?.availableCredit ?? 0)} />
        <KpiCard label="Next Due Date" value={isLoading ? '…' : formatCalendarDate(s?.nextDueDate)} />
        <KpiCard label="Open Requests" value={isLoading ? '…' : (s?.openRequests ?? 0)} />
      </div>
    </div>
  );
}

export function TenantLeasePage() {
  const { pushToast } = useToast();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['tenant-leases-me'],
    queryFn: () =>
      apiRequest<
        Array<{
          id: string;
          startDate: string;
          endDate: string;
          rentAmount: number;
          depositAmount: number;
          status: string;
          unit?: { unitNumber: string; property?: { name: string } };
        }>
      >('/tenants/me/leases'),
  });
  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;
  return (
    <div className="space-y-4">
      <PageHeader title="My Lease" description="View your lease terms and download your signed agreement." />
      <DataTable
        isLoading={isLoading}
        rows={data ?? []}
        rowKey={(r) => r.id}
        columns={[
          { header: 'Property / Unit', key: 'unit', render: (r) => `${r.unit?.property?.name ?? '—'} / ${r.unit?.unitNumber ?? '—'}` },
          { header: 'Term', key: 'term', render: (r) => `${formatCalendarDate(r.startDate)} – ${formatCalendarDate(r.endDate)}` },
          { header: 'Rent', key: 'rent', render: (r) => formatMoney(r.rentAmount) },
          { header: 'Deposit', key: 'dep', render: (r) => formatMoney(r.depositAmount) },
          { header: 'Status', key: 'status', render: (r) => <StatusBadge status={r.status} /> },
          {
            header: 'Agreement',
            key: 'pdf',
            render: (r) => (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void downloadFile(`/leases/${r.id}/pdf`, `lease-${r.id}.pdf`).catch((e) => pushToast(getErrorMessage(e), 'error'))}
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

export function TenantInvoicesPage() {
  const { pushToast } = useToast();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['tenant-invoices-me'],
    queryFn: () =>
      apiRequest<
        Paginated<{ id: string; invoiceNumber: string; dueDate: string; totalAmount: number; balance: number; status: string }>
      >('/tenants/me/invoices?limit=50'),
  });
  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;
  return (
    <div className="space-y-4">
      <PageHeader title="Invoices & Payments" description="Review your invoices and download PDF receipts." />
      <Card className="p-4 bg-muted/40">
        <h2 className="text-sm font-semibold">How to Pay</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Online payment is currently out of scope. Please pay via bank transfer to the property management account or in person at the management office with your invoice number as reference.
        </p>
      </Card>
      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        rowKey={(r) => r.id}
        columns={[
          { header: 'Invoice #', key: 'num', render: (r) => <span className="font-mono text-xs">{r.invoiceNumber}</span> },
          { header: 'Due Date', key: 'due', render: (r) => formatCalendarDate(r.dueDate) },
          { header: 'Total', key: 'total', render: (r) => formatMoney(r.totalAmount) },
          { header: 'Balance', key: 'bal', render: (r) => formatMoney(r.balance) },
          { header: 'Status', key: 'status', render: (r) => <StatusBadge status={r.status} /> },
          {
            header: 'PDF',
            key: 'pdf',
            render: (r) => (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void downloadFile(`/invoices/${r.id}/pdf`, `${r.invoiceNumber}.pdf`).catch((e) => pushToast(getErrorMessage(e), 'error'))}
              >
                PDF
              </Button>
            ),
          },
        ]}
      />
    </div>
  );
}

export function TenantMaintenancePage() {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('PLUMBING');
  const [priority, setPriority] = useState('MEDIUM');
  const [confirmEmergency, setConfirmEmergency] = useState(false);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['tenant-wo-me'],
    queryFn: () =>
      apiRequest<Paginated<{ id: string; workOrderNumber: string; title: string; priority: string; status: string }>>(
        '/tenants/me/work-orders?limit=50',
      ),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest('/work-orders', {
        method: 'POST',
        body: {
          title,
          description,
          category,
          priority,
          ...(priority === 'EMERGENCY' ? { confirmEmergency } : {}),
        },
      }),
    onSuccess: () => {
      pushToast('Maintenance request submitted.', 'success');
      setTitle('');
      setDescription('');
      setConfirmEmergency(false);
      void qc.invalidateQueries({ queryKey: ['tenant-wo-me'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-4">
      <PageHeader title="Maintenance Requests" description="Report issues in your unit and track progress." />
      <Card className="p-4">
        <form
          className="grid gap-3 md:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <div>
            <Label htmlFor="t-wo-title">Title</Label>
            <Input id="t-wo-title" value={title} onChange={(e) => setTitle(e.target.value)} required />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="t-wo-cat">Category</Label>
              <Select id="t-wo-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                {['PLUMBING', 'ELECTRICAL', 'HVAC', 'CLEANING', 'GENERAL', 'OTHER'].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="t-wo-prio">Priority</Label>
              <Select id="t-wo-prio" value={priority} onChange={(e) => setPriority(e.target.value)}>
                {['LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'].map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </Select>
            </div>
          </div>
          <div className="md:col-span-2">
            <Label htmlFor="t-wo-desc">Description</Label>
            <Textarea id="t-wo-desc" value={description} onChange={(e) => setDescription(e.target.value)} required />
          </div>
          {priority === 'EMERGENCY' && (
            <label className="md:col-span-2 flex items-center gap-2 text-sm text-rose-700 dark:text-rose-300">
              <input
                type="checkbox"
                checked={confirmEmergency}
                onChange={(e) => setConfirmEmergency(e.target.checked)}
                required
              />
              I confirm this is a genuine safety/property emergency requiring immediate escalation.
            </label>
          )}
          <div>
            <Button type="submit" disabled={createMutation.isPending || (priority === 'EMERGENCY' && !confirmEmergency)}>
              Submit Request
            </Button>
          </div>
        </form>
      </Card>

      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        rowKey={(r) => r.id}
        columns={[
          { header: 'WO #', key: 'num', render: (r) => <span className="font-mono text-xs">{r.workOrderNumber}</span> },
          { header: 'Title', key: 'title', render: (r) => r.title },
          { header: 'Priority', key: 'priority', render: (r) => <StatusBadge status={r.priority} /> },
          { header: 'Status', key: 'status', render: (r) => <StatusBadge status={r.status} /> },
        ]}
      />
    </div>
  );
}
