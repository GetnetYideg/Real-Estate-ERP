import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, Plus } from 'lucide-react';
import { apiRequest, downloadFile } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataTable, PaginationMeta } from '@/components/DataTable';
import { ErrorState, PageHeader, useToast } from '@/components/Feedback';
import { MoneyInput } from '@/components/MoneyInput';
import { StatusBadge } from '@/components/StatusBadge';
import { Button, Card, Input, Label, Select, Textarea } from '@/components/ui/primitives';
import { formatCalendarDate } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { formatMoney } from '@/lib/money';
import { FINANCE_ROLES } from '@/routes/access';

interface Paginated<T> {
  data: T[];
  meta: PaginationMeta;
}

interface LeaseRow {
  id: string;
  startDate: string;
  endDate: string;
  rentAmount: number;
  depositAmount: number;
  billingDay: number;
  status: string;
  unit?: { id: string; unitNumber: string; property?: { name: string } };
  tenant?: { id: string; name: string };
}

export function LeasesPage() {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const { user } = useAuth();
  const canManage = user?.role === 'ADMIN' || user?.role === 'PROPERTY_MANAGER';

  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [expiringOnly, setExpiringOnly] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [terminateTarget, setTerminateTarget] = useState<LeaseRow | null>(null);
  const [renewTarget, setRenewTarget] = useState<LeaseRow | null>(null);
  const [newEndDate, setNewEndDate] = useState('');

  // Create form state
  const [unitId, setUnitId] = useState('');
  const [tenantId, setTenantId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [rentAmount, setRentAmount] = useState(0);
  const [depositAmount, setDepositAmount] = useState(0);
  const [billingDay, setBillingDay] = useState(1);

  const query = new URLSearchParams({ page: String(page), limit: '20' });
  if (status) query.set('status', status);
  if (expiringOnly) query.set('expiringWithinDays', '60');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['leases', page, status, expiringOnly],
    queryFn: () => apiRequest<Paginated<LeaseRow>>(`/leases?${query.toString()}`),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest('/leases', {
        method: 'POST',
        body: {
          unitId,
          tenantId,
          startDate,
          endDate,
          rentAmount,
          depositAmount,
          billingDay: Number(billingDay),
        },
      }),
    onSuccess: () => {
      pushToast('Draft lease created.', 'success');
      setShowCreate(false);
      void qc.invalidateQueries({ queryKey: ['leases'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  const activateMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/leases/${id}/activate`, { method: 'POST' }),
    onSuccess: () => {
      pushToast('Lease activated and unit marked OCCUPIED.', 'success');
      void qc.invalidateQueries({ queryKey: ['leases'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  const terminateMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiRequest(`/leases/${id}/terminate`, {
        method: 'POST',
        body: { terminationDate: new Date().toISOString().slice(0, 10), reason },
      }),
    onSuccess: () => {
      pushToast('Lease terminated.', 'success');
      void qc.invalidateQueries({ queryKey: ['leases'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  const renewMutation = useMutation({
    mutationFn: ({ id, end }: { id: string; end: string }) =>
      apiRequest(`/leases/${id}/renew`, {
        method: 'POST',
        body: { newEndDate: end },
      }),
    onSuccess: () => {
      pushToast('Renewal draft lease created.', 'success');
      setRenewTarget(null);
      setNewEndDate('');
      void qc.invalidateQueries({ queryKey: ['leases'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Leases"
        description="Manage draft, active, expiring, and terminated leases."
        actions={
          canManage && (
            <Button onClick={() => setShowCreate((v) => !v)}>
              <Plus className="h-4 w-4" /> New Draft Lease
            </Button>
          )
        }
      />

      {showCreate && (
        <Card className="p-4">
          <form
            className="grid gap-3 md:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            <div>
              <Label htmlFor="l-unit">Unit ID</Label>
              <Input id="l-unit" value={unitId} onChange={(e) => setUnitId(e.target.value)} required />
            </div>
            <div>
              <Label htmlFor="l-tenant">Tenant ID</Label>
              <Input id="l-tenant" value={tenantId} onChange={(e) => setTenantId(e.target.value)} required />
            </div>
            <div>
              <Label htmlFor="l-start">Start Date</Label>
              <Input id="l-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
            </div>
            <div>
              <Label htmlFor="l-end">End Date</Label>
              <Input id="l-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
            </div>
            <div>
              <Label htmlFor="l-rent">Monthly Rent</Label>
              <MoneyInput id="l-rent" valueMinor={rentAmount} onChangeMinor={setRentAmount} />
            </div>
            <div>
              <Label htmlFor="l-dep">Security Deposit</Label>
              <MoneyInput id="l-dep" valueMinor={depositAmount} onChangeMinor={setDepositAmount} />
            </div>
            <div>
              <Label htmlFor="l-day">Billing Day (1-28)</Label>
              <Input
                id="l-day"
                type="number"
                min={1}
                max={28}
                value={billingDay}
                onChange={(e) => setBillingDay(Number(e.target.value))}
                required
              />
            </div>
            <div className="flex items-end gap-2">
              <Button type="submit" disabled={createMutation.isPending}>
                Create Draft
              </Button>
              <Button type="button" variant="outline" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Select
          aria-label="Filter by lease status"
          className="w-48"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All statuses</option>
          <option value="DRAFT">Draft</option>
          <option value="ACTIVE">Active</option>
          <option value="EXPIRING">Expiring</option>
          <option value="EXPIRED">Expired</option>
          <option value="TERMINATED">Terminated</option>
        </Select>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={expiringOnly}
            onChange={(e) => {
              setExpiringOnly(e.target.checked);
              setPage(1);
            }}
          />
          Expiring within 60 days
        </label>
      </div>

      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        meta={data?.meta}
        onPageChange={setPage}
        rowKey={(r) => r.id}
        columns={[
          {
            header: 'Property / Unit',
            key: 'unit',
            render: (r) => `${r.unit?.property?.name ?? '—'} / ${r.unit?.unitNumber ?? '—'}`,
          },
          { header: 'Tenant', key: 'tenant', render: (r) => r.tenant?.name ?? '—' },
          {
            header: 'Term',
            key: 'term',
            render: (r) => `${formatCalendarDate(r.startDate)} – ${formatCalendarDate(r.endDate)}`,
          },
          { header: 'Rent', key: 'rent', render: (r) => formatMoney(r.rentAmount) },
          { header: 'Status', key: 'status', render: (r) => <StatusBadge status={r.status} /> },
          {
            header: 'Actions',
            key: 'actions',
            render: (r) => (
              <div className="flex flex-wrap gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void downloadFile(`/leases/${r.id}/pdf`, `lease-${r.id}.pdf`).catch((e) => pushToast(getErrorMessage(e), 'error'))}
                >
                  <FileText className="h-3.5 w-3.5" /> PDF
                </Button>
                {canManage && r.status === 'DRAFT' && (
                  <Button
                    size="sm"
                    disabled={activateMutation.isPending}
                    onClick={() => activateMutation.mutate(r.id)}
                  >
                    Activate
                  </Button>
                )}
                {canManage && (r.status === 'ACTIVE' || r.status === 'EXPIRING') && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => setRenewTarget(r)}>
                      Renew
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => setTerminateTarget(r)}>
                      Terminate
                    </Button>
                  </>
                )}
              </div>
            ),
          },
        ]}
      />

      {renewTarget && (
        <Card className="p-4 border-primary/40">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <Label htmlFor="renew-end">New End Date for {renewTarget.tenant?.name}</Label>
              <Input
                id="renew-end"
                type="date"
                value={newEndDate}
                onChange={(e) => setNewEndDate(e.target.value)}
              />
            </div>
            <Button
              disabled={!newEndDate || renewMutation.isPending}
              onClick={() => renewMutation.mutate({ id: renewTarget.id, end: newEndDate })}
            >
              Create Renewal Draft
            </Button>
            <Button variant="outline" onClick={() => setRenewTarget(null)}>
              Cancel
            </Button>
          </div>
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(terminateTarget)}
        onOpenChange={(open) => !open && setTerminateTarget(null)}
        title="Terminate Lease"
        description="This terminates the active lease, settles the deposit, and cancels any pending renewal draft."
        confirmLabel="Terminate Lease"
        destructive
        requireReason
        isLoading={terminateMutation.isPending}
        onConfirm={async (reason) => {
          if (terminateTarget) {
            await terminateMutation.mutateAsync({ id: terminateTarget.id, reason });
          }
        }}
      />
    </div>
  );
}

interface InvoiceRow {
  id: string;
  invoiceNumber: string;
  type: string;
  status: string;
  dueDate: string;
  totalAmount: number;
  paidAmount: number;
  balance: number;
  lateFeeAmount: number;
  lease?: { tenant?: { name: string }; unit?: { unitNumber: string; property?: { name: string } } };
}

export function BillingPage() {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const { user } = useAuth();
  const isFinance = Boolean(user && FINANCE_ROLES.includes(user.role));

  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [payTarget, setPayTarget] = useState<InvoiceRow | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState('BANK_TRANSFER');
  const [payRef, setPayRef] = useState('');
  const [voidTarget, setVoidTarget] = useState<InvoiceRow | null>(null);
  const [waiveTarget, setWaiveTarget] = useState<InvoiceRow | null>(null);

  const query = new URLSearchParams({ page: String(page), limit: '20' });
  if (status) query.set('status', status);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['invoices', page, status],
    queryFn: () => apiRequest<Paginated<InvoiceRow>>(`/invoices?${query.toString()}`),
  });

  const payMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ balance?: number; creditCreated?: number }>(`/invoices/${payTarget?.id}/payments`, {
        method: 'POST',
        body: {
          amount: payAmount,
          method: payMethod,
          reference: payRef || undefined,
          paidAt: new Date().toISOString().slice(0, 10),
        },
      }),
    onSuccess: (res) => {
      pushToast(
        `Payment recorded. Remaining balance: ${formatMoney(res.balance ?? 0)}.`,
        'success',
      );
      setPayTarget(null);
      setPayAmount(0);
      setPayRef('');
      void qc.invalidateQueries({ queryKey: ['invoices'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  const voidMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiRequest(`/invoices/${id}/void`, { method: 'POST', body: { reason } }),
    onSuccess: () => {
      pushToast('Invoice voided.', 'success');
      void qc.invalidateQueries({ queryKey: ['invoices'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  const waiveMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiRequest(`/invoices/${id}/waive-late-fee`, { method: 'POST', body: { reason } }),
    onSuccess: () => {
      pushToast('Late fee waived.', 'success');
      void qc.invalidateQueries({ queryKey: ['invoices'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Billing & Invoices"
        description="Track rent invoices, record payments, waive late fees, and download PDFs."
        actions={
          <Button
            variant="outline"
            onClick={() => void downloadFile('/reports/arrears/export?format=csv', 'arrears.csv').catch((e) => pushToast(getErrorMessage(e), 'error'))}
          >
            <Download className="h-4 w-4" /> Export Arrears CSV
          </Button>
        }
      />

      <div className="flex flex-wrap gap-3">
        <Select
          aria-label="Filter invoices by status"
          className="w-48"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All statuses</option>
          <option value="ISSUED">Issued</option>
          <option value="PARTIALLY_PAID">Partially Paid</option>
          <option value="PAID">Paid</option>
          <option value="OVERDUE">Overdue</option>
          <option value="VOID">Void</option>
        </Select>
      </div>

      {payTarget && (
        <Card className="p-4 border-primary/40">
          <h3 className="mb-3 font-semibold">
            Record Payment — {payTarget.invoiceNumber} (Balance: {formatMoney(payTarget.balance)})
          </h3>
          <form
            className="grid gap-3 md:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              payMutation.mutate();
            }}
          >
            <div>
              <Label htmlFor="p-amt">Amount</Label>
              <MoneyInput id="p-amt" valueMinor={payAmount} onChangeMinor={setPayAmount} />
            </div>
            <div>
              <Label htmlFor="p-method">Method</Label>
              <Select id="p-method" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                <option value="BANK_TRANSFER">Bank Transfer</option>
                <option value="CASH">Cash</option>
                <option value="CARD">Card</option>
                <option value="MOBILE_MONEY">Mobile Money</option>
                <option value="OTHER">Other</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="p-ref">Reference</Label>
              <Input id="p-ref" value={payRef} onChange={(e) => setPayRef(e.target.value)} />
            </div>
            <div className="flex items-end gap-2">
              <Button type="submit" disabled={payAmount <= 0 || payMutation.isPending}>
                Save Payment
              </Button>
              <Button type="button" variant="outline" onClick={() => setPayTarget(null)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}

      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        meta={data?.meta}
        onPageChange={setPage}
        rowKey={(r) => r.id}
        columns={[
          { header: 'Invoice #', key: 'num', render: (r) => <span className="font-mono text-xs">{r.invoiceNumber}</span> },
          { header: 'Type', key: 'type', render: (r) => r.type },
          { header: 'Tenant', key: 'tenant', render: (r) => r.lease?.tenant?.name ?? '—' },
          { header: 'Due Date', key: 'due', render: (r) => formatCalendarDate(r.dueDate) },
          { header: 'Total', key: 'total', render: (r) => formatMoney(r.totalAmount) },
          { header: 'Balance', key: 'bal', render: (r) => formatMoney(r.balance) },
          { header: 'Status', key: 'status', render: (r) => <StatusBadge status={r.status} /> },
          {
            header: 'Actions',
            key: 'actions',
            render: (r) => (
              <div className="flex flex-wrap gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void downloadFile(`/invoices/${r.id}/pdf`, `${r.invoiceNumber}.pdf`).catch((e) => pushToast(getErrorMessage(e), 'error'))}
                >
                  PDF
                </Button>
                {r.status !== 'VOID' && r.status !== 'PAID' && (
                  <Button
                    size="sm"
                    onClick={() => {
                      setPayTarget(r);
                      setPayAmount(r.balance);
                    }}
                  >
                    Pay
                  </Button>
                )}
                {r.lateFeeAmount > 0 && r.status !== 'VOID' && (
                  <Button size="sm" variant="secondary" onClick={() => setWaiveTarget(r)}>
                    Waive Fee
                  </Button>
                )}
                {isFinance && r.paidAmount === 0 && r.status !== 'VOID' && (
                  <Button size="sm" variant="destructive" onClick={() => setVoidTarget(r)}>
                    Void
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />

      <ConfirmDialog
        open={Boolean(voidTarget)}
        onOpenChange={(open) => !open && setVoidTarget(null)}
        title="Void Invoice"
        description={`Voiding ${voidTarget?.invoiceNumber ?? ''} permanently cancels it and posts a reversal entry.`}
        confirmLabel="Void Invoice"
        destructive
        requireReason
        isLoading={voidMutation.isPending}
        onConfirm={async (reason) => {
          if (voidTarget) await voidMutation.mutateAsync({ id: voidTarget.id, reason });
        }}
      />

      <ConfirmDialog
        open={Boolean(waiveTarget)}
        onOpenChange={(open) => !open && setWaiveTarget(null)}
        title="Waive Late Fee"
        description={`Waive ${formatMoney(waiveTarget?.lateFeeAmount ?? 0)} late fee on ${waiveTarget?.invoiceNumber ?? ''}?`}
        confirmLabel="Waive Fee"
        requireReason
        isLoading={waiveMutation.isPending}
        onConfirm={async (reason) => {
          if (waiveTarget) await waiveMutation.mutateAsync({ id: waiveTarget.id, reason });
        }}
      />
    </div>
  );
}

interface WorkOrderRow {
  id: string;
  workOrderNumber: string;
  title: string;
  category: string;
  priority: string;
  status: string;
  estimatedCost?: number | null;
  actualCost?: number | null;
  property?: { name: string };
  unit?: { unitNumber: string };
  vendor?: { companyName: string } | null;
}

export function MaintenancePage() {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [assignTarget, setAssignTarget] = useState<WorkOrderRow | null>(null);
  const [vendorId, setVendorId] = useState('');
  const [completeTarget, setCompleteTarget] = useState<WorkOrderRow | null>(null);
  const [actualCost, setActualCost] = useState(0);
  const [costBorneBy, setCostBorneBy] = useState('OWNER');
  const [completionNotes, setCompletionNotes] = useState('');

  // Create form
  const [unitId, setUnitId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('PLUMBING');
  const [newPriority, setNewPriority] = useState('MEDIUM');

  const query = new URLSearchParams({ page: String(page), limit: '20' });
  if (status) query.set('status', status);
  if (priority) query.set('priority', priority);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['work-orders', page, status, priority],
    queryFn: () => apiRequest<Paginated<WorkOrderRow>>(`/work-orders?${query.toString()}`),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest('/work-orders', {
        method: 'POST',
        body: { unitId, title, description, category, priority: newPriority },
      }),
    onSuccess: () => {
      pushToast('Work order created.', 'success');
      setShowCreate(false);
      setTitle('');
      setDescription('');
      void qc.invalidateQueries({ queryKey: ['work-orders'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  const assignMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/work-orders/${assignTarget?.id}/assign`, {
        method: 'PATCH',
        body: { vendorId },
      }),
    onSuccess: () => {
      pushToast('Vendor assigned.', 'success');
      setAssignTarget(null);
      setVendorId('');
      void qc.invalidateQueries({ queryKey: ['work-orders'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, next }: { id: string; next: string }) =>
      apiRequest(`/work-orders/${id}/status`, { method: 'PATCH', body: { status: next } }),
    onSuccess: () => {
      pushToast('Work order updated.', 'success');
      void qc.invalidateQueries({ queryKey: ['work-orders'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  const completeMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/work-orders/${completeTarget?.id}/complete`, {
        method: 'POST',
        body: { actualCost, costBorneBy, completionNotes },
      }),
    onSuccess: () => {
      pushToast('Work order completed and expense recorded.', 'success');
      setCompleteTarget(null);
      setActualCost(0);
      setCompletionNotes('');
      void qc.invalidateQueries({ queryKey: ['work-orders'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Maintenance & Work Orders"
        description="Assign vendors, track SLAs, and record completion costs."
        actions={
          <Button onClick={() => setShowCreate((v) => !v)}>
            <Plus className="h-4 w-4" /> New Work Order
          </Button>
        }
      />

      {showCreate && (
        <Card className="p-4">
          <form
            className="grid gap-3 md:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            <div>
              <Label htmlFor="wo-unit">Unit ID</Label>
              <Input id="wo-unit" value={unitId} onChange={(e) => setUnitId(e.target.value)} required />
            </div>
            <div>
              <Label htmlFor="wo-title">Title</Label>
              <Input id="wo-title" value={title} onChange={(e) => setTitle(e.target.value)} required />
            </div>
            <div>
              <Label htmlFor="wo-cat">Category</Label>
              <Select id="wo-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                {['PLUMBING', 'ELECTRICAL', 'HVAC', 'CLEANING', 'PAINTING', 'CARPENTRY', 'PEST_CONTROL', 'GENERAL', 'OTHER'].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="wo-prio">Priority</Label>
              <Select id="wo-prio" value={newPriority} onChange={(e) => setNewPriority(e.target.value)}>
                {['LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'].map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </Select>
            </div>
            <div className="md:col-span-2">
              <Label htmlFor="wo-desc">Description</Label>
              <Textarea id="wo-desc" value={description} onChange={(e) => setDescription(e.target.value)} required />
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={createMutation.isPending}>Create</Button>
              <Button type="button" variant="outline" onClick={() => setShowCreate(false)}>Cancel</Button>
            </div>
          </form>
        </Card>
      )}

      <div className="flex flex-wrap gap-3">
        <Select aria-label="Filter status" className="w-44" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          {['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED'].map((s) => (
            <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
          ))}
        </Select>
        <Select aria-label="Filter priority" className="w-44" value={priority} onChange={(e) => { setPriority(e.target.value); setPage(1); }}>
          <option value="">All priorities</option>
          {['LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'].map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </Select>
      </div>

      {assignTarget && (
        <Card className="p-4 border-primary/40 flex flex-wrap items-end gap-3">
          <div>
            <Label htmlFor="assign-v">Vendor ID for {assignTarget.workOrderNumber}</Label>
            <Input id="assign-v" value={vendorId} onChange={(e) => setVendorId(e.target.value)} />
          </div>
          <Button disabled={!vendorId || assignMutation.isPending} onClick={() => assignMutation.mutate()}>Assign</Button>
          <Button variant="outline" onClick={() => setAssignTarget(null)}>Cancel</Button>
        </Card>
      )}

      {completeTarget && (
        <Card className="p-4 border-primary/40">
          <h3 className="mb-3 font-semibold">Complete {completeTarget.workOrderNumber}</h3>
          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <Label htmlFor="comp-cost">Actual Cost</Label>
              <MoneyInput id="comp-cost" valueMinor={actualCost} onChangeMinor={setActualCost} />
            </div>
            <div>
              <Label htmlFor="comp-borne">Cost Borne By</Label>
              <Select id="comp-borne" value={costBorneBy} onChange={(e) => setCostBorneBy(e.target.value)}>
                <option value="OWNER">Owner</option>
                <option value="TENANT">Tenant</option>
                <option value="COMPANY">Company</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="comp-notes">Completion Notes</Label>
              <Input id="comp-notes" value={completionNotes} onChange={(e) => setCompletionNotes(e.target.value)} />
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <Button disabled={completeMutation.isPending} onClick={() => completeMutation.mutate()}>Submit Completion</Button>
            <Button variant="outline" onClick={() => setCompleteTarget(null)}>Cancel</Button>
          </div>
        </Card>
      )}

      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        meta={data?.meta}
        onPageChange={setPage}
        rowKey={(r) => r.id}
        columns={[
          { header: 'WO #', key: 'num', render: (r) => <span className="font-mono text-xs">{r.workOrderNumber}</span> },
          { header: 'Title', key: 'title', render: (r) => r.title },
          { header: 'Property / Unit', key: 'unit', render: (r) => `${r.property?.name ?? '—'} / ${r.unit?.unitNumber ?? '—'}` },
          { header: 'Priority', key: 'priority', render: (r) => <StatusBadge status={r.priority} /> },
          { header: 'Status', key: 'status', render: (r) => <StatusBadge status={r.status} /> },
          { header: 'Vendor', key: 'vendor', render: (r) => r.vendor?.companyName ?? 'Unassigned' },
          {
            header: 'Actions',
            key: 'actions',
            render: (r) => (
              <div className="flex flex-wrap gap-1">
                {r.status === 'OPEN' && <Button size="sm" variant="outline" onClick={() => setAssignTarget(r)}>Assign</Button>}
                {r.status === 'ASSIGNED' && <Button size="sm" onClick={() => statusMutation.mutate({ id: r.id, next: 'IN_PROGRESS' })}>Start</Button>}
                {r.status === 'IN_PROGRESS' && <Button size="sm" onClick={() => setCompleteTarget(r)}>Complete</Button>}
                {r.status === 'COMPLETED' && <Button size="sm" variant="secondary" onClick={() => statusMutation.mutate({ id: r.id, next: 'CLOSED' })}>Close</Button>}
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}
