import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, AlertTriangle } from 'lucide-react';
import { apiRequest, downloadFile } from '@/api/client';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataTable, PaginationMeta } from '@/components/DataTable';
import { ErrorState, PageHeader, useToast } from '@/components/Feedback';
import { MoneyInput } from '@/components/MoneyInput';
import { StatusBadge } from '@/components/StatusBadge';
import { Button, Card, Input, Label, Textarea } from '@/components/ui/primitives';
import { formatCalendarDate, formatDateTime } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { formatMoney } from '@/lib/money';

interface Paginated<T> {
  data: T[];
  meta: PaginationMeta;
}

interface AccountRow {
  id: string;
  code: string;
  name: string;
  type: string;
  normalBalance: string;
  isSystem: boolean;
  isActive: boolean;
}

interface StatementRow {
  id: string;
  statementNumber: string;
  ownerId: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  grossRent: number;
  managementFee: number;
  expensesDeducted: number;
  netPayout: number;
  owner?: { name: string };
}

interface JournalRow {
  id: string;
  entryNumber: string;
  entryDate: string;
  description: string;
  sourceType: string;
  status: string;
}

export function FinancePage() {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const [tab, setTab] = useState<'statements' | 'accounts' | 'journals' | 'trial-balance'>('statements');
  const [finalizeTarget, setFinalizeTarget] = useState<StatementRow | null>(null);
  const [voidTarget, setVoidTarget] = useState<StatementRow | null>(null);
  const [payoutTarget, setPayoutTarget] = useState<StatementRow | null>(null);
  const [payoutAmount, setPayoutAmount] = useState(0);
  const [payoutRef, setPayoutRef] = useState('');
  const [periodStart, setPeriodStart] = useState('2026-11-01');
  const [periodEnd, setPeriodEnd] = useState('2026-11-30');

  const statementsQuery = useQuery({
    queryKey: ['owner-statements'],
    queryFn: () => apiRequest<Paginated<StatementRow>>('/owner-statements?limit=50'),
    enabled: tab === 'statements',
  });

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: () => apiRequest<AccountRow[]>('/accounts'),
    enabled: tab === 'accounts',
  });

  const journalsQuery = useQuery({
    queryKey: ['journal-entries'],
    queryFn: () => apiRequest<Paginated<JournalRow>>('/journal-entries?limit=50'),
    enabled: tab === 'journals',
  });

  const tbQuery = useQuery({
    queryKey: ['trial-balance'],
    queryFn: () =>
      apiRequest<{
        totalDebits: number;
        totalCredits: number;
        balanced: boolean;
        rows: Array<{ code: string; name: string; debit: number; credit: number }>;
      }>('/reports/trial-balance'),
    enabled: tab === 'trial-balance',
  });

  const generateMutation = useMutation({
    mutationFn: () =>
      apiRequest('/owner-statements/generate', {
        method: 'POST',
        body: { periodStart, periodEnd },
      }),
    onSuccess: () => {
      pushToast('Draft owner statements generated.', 'success');
      void qc.invalidateQueries({ queryKey: ['owner-statements'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  const finalizeMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/owner-statements/${id}/finalize`, { method: 'POST' }),
    onSuccess: () => {
      pushToast('Statement finalized and posted to ledger.', 'success');
      void qc.invalidateQueries({ queryKey: ['owner-statements'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  const voidMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiRequest(`/owner-statements/${id}/void`, { method: 'POST', body: { reason } }),
    onSuccess: () => {
      pushToast('Statement voided and source items released.', 'success');
      void qc.invalidateQueries({ queryKey: ['owner-statements'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  const payoutMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/owner-statements/${payoutTarget?.id}/payouts`, {
        method: 'POST',
        body: {
          amount: payoutAmount,
          method: 'BANK_TRANSFER',
          reference: payoutRef || 'WIRE',
          paidAt: new Date().toISOString().slice(0, 10),
        },
      }),
    onSuccess: () => {
      pushToast('Payout recorded.', 'success');
      setPayoutTarget(null);
      setPayoutAmount(0);
      setPayoutRef('');
      void qc.invalidateQueries({ queryKey: ['owner-statements'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  return (
    <div className="space-y-4">
      <PageHeader title="Finance & General Ledger" description="Double-entry accounting, owner statements, and payouts." />

      <div className="flex flex-wrap gap-2 border-b pb-2">
        {(['statements', 'accounts', 'journals', 'trial-balance'] as const).map((t) => (
          <Button key={t} size="sm" variant={tab === t ? 'default' : 'ghost'} onClick={() => setTab(t)}>
            {t.replace('-', ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
          </Button>
        ))}
      </div>

      {tab === 'statements' && (
        <div className="space-y-4">
          <Card className="flex flex-wrap items-end gap-3 p-4">
            <div>
              <Label htmlFor="st-start">Period Start</Label>
              <Input id="st-start" type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="st-end">Period End</Label>
              <Input id="st-end" type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
            </div>
            <Button disabled={generateMutation.isPending} onClick={() => generateMutation.mutate()}>
              Generate Statements
            </Button>
          </Card>

          {payoutTarget && (
            <Card className="p-4 border-primary/40 flex flex-wrap items-end gap-3">
              <div>
                <Label htmlFor="pay-owner">Payout Amount ({payoutTarget.statementNumber})</Label>
                <MoneyInput id="pay-owner" valueMinor={payoutAmount} onChangeMinor={setPayoutAmount} />
              </div>
              <div>
                <Label htmlFor="pay-owner-ref">Reference</Label>
                <Input id="pay-owner-ref" value={payoutRef} onChange={(e) => setPayoutRef(e.target.value)} />
              </div>
              <Button disabled={payoutAmount <= 0 || payoutMutation.isPending} onClick={() => payoutMutation.mutate()}>
                Record Payout
              </Button>
              <Button variant="outline" onClick={() => setPayoutTarget(null)}>Cancel</Button>
            </Card>
          )}

          <DataTable
            isLoading={statementsQuery.isLoading}
            rows={statementsQuery.data?.data ?? []}
            rowKey={(r) => r.id}
            columns={[
              { header: 'Statement #', key: 'num', render: (r) => <span className="font-mono text-xs">{r.statementNumber}</span> },
              { header: 'Owner', key: 'owner', render: (r) => r.owner?.name ?? r.ownerId },
              { header: 'Period', key: 'period', render: (r) => `${formatCalendarDate(r.periodStart)} – ${formatCalendarDate(r.periodEnd)}` },
              { header: 'Gross Rent', key: 'gross', render: (r) => formatMoney(r.grossRent) },
              { header: 'Fees', key: 'fees', render: (r) => formatMoney(r.managementFee) },
              { header: 'Net Payout', key: 'net', render: (r) => formatMoney(r.netPayout) },
              { header: 'Status', key: 'status', render: (r) => <StatusBadge status={r.status} /> },
              {
                header: 'Actions',
                key: 'actions',
                render: (r) => (
                  <div className="flex flex-wrap gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void downloadFile(`/owner-statements/${r.id}/pdf`, `${r.statementNumber}.pdf`).catch((e) => pushToast(getErrorMessage(e), 'error'))}
                    >
                      PDF
                    </Button>
                    {r.status === 'DRAFT' && (
                      <Button size="sm" onClick={() => setFinalizeTarget(r)}>Finalize</Button>
                    )}
                    {r.status === 'FINALIZED' && (
                      <>
                        <Button
                          size="sm"
                          onClick={() => {
                            setPayoutTarget(r);
                            setPayoutAmount(r.netPayout);
                          }}
                        >
                          Pay Out
                        </Button>
                        <Button size="sm" variant="destructive" onClick={() => setVoidTarget(r)}>Void</Button>
                      </>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}

      {tab === 'accounts' && (
        <DataTable
          isLoading={accountsQuery.isLoading}
          rows={accountsQuery.data ?? []}
          rowKey={(r) => r.id}
          columns={[
            { header: 'Code', key: 'code', render: (r) => <span className="font-mono">{r.code}</span> },
            { header: 'Name', key: 'name', render: (r) => r.name },
            { header: 'Type', key: 'type', render: (r) => r.type },
            { header: 'Normal Balance', key: 'nb', render: (r) => r.normalBalance },
            { header: 'System', key: 'sys', render: (r) => (r.isSystem ? 'Yes' : 'No') },
          ]}
        />
      )}

      {tab === 'journals' && (
        <DataTable
          isLoading={journalsQuery.isLoading}
          rows={journalsQuery.data?.data ?? []}
          rowKey={(r) => r.id}
          columns={[
            { header: 'Entry #', key: 'num', render: (r) => <span className="font-mono text-xs">{r.entryNumber}</span> },
            { header: 'Date', key: 'date', render: (r) => formatCalendarDate(r.entryDate) },
            { header: 'Source', key: 'src', render: (r) => r.sourceType },
            { header: 'Description', key: 'desc', render: (r) => r.description },
            { header: 'Status', key: 'status', render: (r) => <StatusBadge status={r.status} /> },
          ]}
        />
      )}

      {tab === 'trial-balance' && (
        <div className="space-y-3">
          {tbQuery.data && (
            <Card className="flex items-center justify-between p-4">
              <div className="flex items-center gap-2 font-semibold">
                {tbQuery.data.balanced ? (
                  <>
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" /> Ledger Balanced
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-5 w-5 text-rose-600" /> Ledger Out of Balance
                  </>
                )}
              </div>
              <div className="text-sm">
                Debits: <strong>{formatMoney(tbQuery.data.totalDebits)}</strong> · Credits:{' '}
                <strong>{formatMoney(tbQuery.data.totalCredits)}</strong>
              </div>
            </Card>
          )}
          <DataTable
            isLoading={tbQuery.isLoading}
            rows={tbQuery.data?.rows ?? []}
            rowKey={(r) => r.code}
            columns={[
              { header: 'Code', key: 'code', render: (r) => <span className="font-mono">{r.code}</span> },
              { header: 'Account', key: 'name', render: (r) => r.name },
              { header: 'Debit', key: 'debit', render: (r) => formatMoney(r.debit) },
              { header: 'Credit', key: 'credit', render: (r) => formatMoney(r.credit) },
            ]}
          />
        </div>
      )}

      <ConfirmDialog
        open={Boolean(finalizeTarget)}
        onOpenChange={(open) => !open && setFinalizeTarget(null)}
        title="Finalize Owner Statement"
        description={`Finalizing ${finalizeTarget?.statementNumber ?? ''} locks all numbers and posts management fee entries to the ledger.`}
        confirmLabel="Finalize"
        isLoading={finalizeMutation.isPending}
        onConfirm={async () => {
          if (finalizeTarget) await finalizeMutation.mutateAsync(finalizeTarget.id);
        }}
      />

      <ConfirmDialog
        open={Boolean(voidTarget)}
        onOpenChange={(open) => !open && setVoidTarget(null)}
        title="Void Owner Statement"
        description={`Voiding ${voidTarget?.statementNumber ?? ''} reverses its ledger entry and releases linked payments and expenses.`}
        confirmLabel="Void Statement"
        destructive
        requireReason
        isLoading={voidMutation.isPending}
        onConfirm={async (reason) => {
          if (voidTarget) await voidMutation.mutateAsync({ id: voidTarget.id, reason });
        }}
      />
    </div>
  );
}

const REPORT_CATALOG = [
  { id: 'rent-roll', label: 'Rent Roll', path: '/reports/rent-roll', csv: true, pdf: true },
  { id: 'occupancy', label: 'Occupancy & Vacancy', path: '/reports/occupancy', csv: true, pdf: false },
  { id: 'lease-expiry', label: 'Lease Expiries', path: '/reports/lease-expiry?within=90', csv: true, pdf: false },
  { id: 'arrears', label: 'Arrears Aging', path: '/reports/arrears/export', csv: true, pdf: true },
  { id: 'expenses-by-category', label: 'Expenses by Category', path: '/reports/expenses-by-category', csv: true, pdf: false },
  { id: 'vendor-performance', label: 'Vendor Performance', path: '/reports/vendor-performance', csv: true, pdf: false },
  { id: 'tenant-behavior', label: 'Tenant Payment Behavior', path: '/reports/tenant-payment-behavior', csv: true, pdf: false },
];

export function ReportsHubPage() {
  const { pushToast } = useToast();

  const triggerDownload = (path: string, format: 'csv' | 'pdf', id: string) => {
    const sep = path.includes('?') ? '&' : '?';
    void downloadFile(`${path}${sep}format=${format}`, `${id}.${format}`).catch((e) =>
      pushToast(getErrorMessage(e), 'error'),
    );
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Reports Hub" description="Export role-scoped CSV (formula-safe UTF-8 BOM) and PDF reports." />
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {REPORT_CATALOG.map((rep) => (
          <Card key={rep.id} className="flex flex-col justify-between gap-4 p-4">
            <div className="font-semibold">{rep.label}</div>
            <div className="flex gap-2">
              {rep.csv && (
                <Button size="sm" variant="outline" onClick={() => triggerDownload(rep.path, 'csv', rep.id)}>
                  <Download className="h-3.5 w-3.5" /> CSV
                </Button>
              )}
              {rep.pdf && (
                <Button size="sm" variant="outline" onClick={() => triggerDownload(rep.path, 'pdf', rep.id)}>
                  <Download className="h-3.5 w-3.5" /> PDF
                </Button>
              )}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

interface UserRow {
  id: string;
  email: string;
  role: string;
  status: string;
  createdAt: string;
}

export function AdminUsersPage() {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const [page, setPage] = useState(1);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['admin-users', page],
    queryFn: () => apiRequest<Paginated<UserRow>>(`/users?page=${page}&limit=25`),
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiRequest(`/users/${id}/status`, { method: 'PATCH', body: { status } }),
    onSuccess: () => {
      pushToast('User status updated.', 'success');
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  const resendMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/users/${id}/resend-invitation`, { method: 'POST' }),
    onSuccess: () => pushToast('Invitation resent.', 'success'),
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-4">
      <PageHeader title="Users & Access" description="Manage accounts, statuses, and pending invitations." />
      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        meta={data?.meta}
        onPageChange={setPage}
        rowKey={(r) => r.id}
        columns={[
          { header: 'Email', key: 'email', render: (r) => r.email },
          { header: 'Role', key: 'role', render: (r) => r.role },
          { header: 'Status', key: 'status', render: (r) => <StatusBadge status={r.status} /> },
          { header: 'Created', key: 'created', render: (r) => formatDateTime(r.createdAt) },
          {
            header: 'Actions',
            key: 'actions',
            render: (r) => (
              <div className="flex gap-1">
                {r.status === 'PENDING' && (
                  <Button size="sm" variant="outline" onClick={() => resendMutation.mutate(r.id)}>
                    Resend Invite
                  </Button>
                )}
                {r.status === 'ACTIVE' && (
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => statusMutation.mutate({ id: r.id, status: 'DISABLED' })}
                  >
                    Disable
                  </Button>
                )}
                {r.status === 'DISABLED' && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => statusMutation.mutate({ id: r.id, status: 'ACTIVE' })}
                  >
                    Enable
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

interface AuditLogRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorId: string | null;
  createdAt: string;
  metadata?: unknown;
}

export function AdminAuditLogsPage() {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');

  const query = new URLSearchParams({ page: String(page), limit: '25' });
  if (action) query.set('action', action);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['audit-logs', page, action],
    queryFn: () => apiRequest<Paginated<AuditLogRow>>(`/audit-logs?${query.toString()}`),
  });

  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-4">
      <PageHeader title="Audit Logs" description="Immutable security and operational audit trail (secrets redacted)." />
      <div className="flex gap-2">
        <Input
          placeholder="Filter by action (e.g. LOGIN_SUCCESS)"
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setPage(1);
          }}
          className="max-w-xs"
        />
      </div>
      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        meta={data?.meta}
        onPageChange={setPage}
        rowKey={(r) => r.id}
        columns={[
          { header: 'Timestamp', key: 'ts', render: (r) => formatDateTime(r.createdAt) },
          { header: 'Action', key: 'action', render: (r) => <span className="font-mono text-xs">{r.action}</span> },
          { header: 'Entity', key: 'entity', render: (r) => `${r.entityType} ${r.entityId ? `(${r.entityId.slice(0, 8)}…)` : ''}` },
          { header: 'Actor', key: 'actor', render: (r) => r.actorId ? r.actorId.slice(0, 8) : 'System' },
        ]}
      />
    </div>
  );
}

export function AdminSettingsPage() {
  const { pushToast } = useToast();
  const billingQuery = useQuery({
    queryKey: ['billing-settings'],
    queryFn: () => apiRequest<{ gracePeriodDays: number; paymentInstructions?: string | null }>('/billing/settings'),
  });

  const [instructions, setInstructions] = useState('');
  const saveInstructions = useMutation({
    mutationFn: () =>
      apiRequest('/billing/settings', {
        method: 'PATCH',
        body: { paymentInstructions: instructions || billingQuery.data?.paymentInstructions || '' },
      }),
    onSuccess: () => pushToast('Billing payment instructions saved.', 'success'),
    onError: (err) => pushToast(getErrorMessage(err), 'error'),
  });

  return (
    <div className="space-y-4 max-w-2xl">
      <PageHeader title="System Settings" description="Configure tenant payment instructions and module thresholds." />
      <Card className="p-6 space-y-4">
        <div>
          <h2 className="font-semibold">Tenant Payment Instructions</h2>
          <p className="text-xs text-muted-foreground">
            Shown on the Tenant Portal Invoices screen (online payment gateway is out of scope).
          </p>
        </div>
        <Textarea
          value={instructions || billingQuery.data?.paymentInstructions || ''}
          onChange={(e) => setInstructions(e.target.value)}
          rows={4}
        />
        <Button disabled={saveInstructions.isPending} onClick={() => saveInstructions.mutate()}>
          Save Instructions
        </Button>
      </Card>
    </div>
  );
}
