import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/api/client';
import { DataTable, PaginationMeta } from '@/components/DataTable';
import { PageHeader } from '@/components/Feedback';
import { StatusBadge } from '@/components/StatusBadge';
import { Input } from '@/components/ui/primitives';
import { formatMoney } from '@/lib/money';

interface PropertyRow {
  id: string;
  name: string;
  city: string;
  type: string;
  isActive: boolean;
  managementFeeType: string;
  managementFeeValue: number;
  owner?: { name: string };
}

interface OwnerRow {
  id: string;
  name: string;
  phone: string | null;
  isActive: boolean;
  user?: { email: string; status: string };
}

interface TenantRow {
  id: string;
  name: string;
  phone: string | null;
  screeningStatus: string;
  user?: { email: string; status: string };
}

interface VendorRow {
  id: string;
  name: string;
  category: string;
  phone: string | null;
  isActive: boolean;
  averageRating: string | null;
  hourlyRate: number | null;
}

function useUrlPage() {
  const [params, setParams] = useSearchParams();
  const page = Number(params.get('page') || 1);
  const search = params.get('search') || '';
  const setPage = (p: number) => {
    const next = new URLSearchParams(params);
    next.set('page', String(p));
    setParams(next);
  };
  const setSearch = (s: string) => {
    const next = new URLSearchParams(params);
    next.set('search', s);
    next.set('page', '1');
    setParams(next);
  };
  return { page, search, setPage, setSearch };
}

export function PropertiesPage() {
  const { page, search, setPage, setSearch } = useUrlPage();
  const { data, isLoading } = useQuery({
    queryKey: ['properties', page, search],
    queryFn: () =>
      apiRequest<{ data: PropertyRow[]; meta: PaginationMeta }>(
        `/properties?page=${page}&limit=20${search ? `&search=${encodeURIComponent(search)}` : ''}`,
      ),
  });

  return (
    <div>
      <PageHeader title="Properties" description="Portfolio buildings and fee schedules" />
      <div className="mb-4 max-w-sm">
        <Input
          placeholder="Search properties..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        meta={data?.meta}
        onPageChange={setPage}
        rowKey={(r) => r.id}
        columns={[
          { key: 'name', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
          { key: 'city', header: 'City', render: (r) => r.city },
          { key: 'type', header: 'Type', render: (r) => r.type.replace(/_/g, ' ') },
          {
            key: 'fee',
            header: 'Mgmt Fee',
            render: (r) =>
              r.managementFeeType === 'PERCENTAGE'
                ? `${(r.managementFeeValue / 100).toFixed(2)}%`
                : formatMoney(r.managementFeeValue),
          },
          { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.isActive ? 'ACTIVE' : 'DISABLED'} /> },
        ]}
      />
    </div>
  );
}

export function OwnersPage() {
  const { page, search, setPage, setSearch } = useUrlPage();
  const { data, isLoading } = useQuery({
    queryKey: ['owners', page, search],
    queryFn: () =>
      apiRequest<{ data: OwnerRow[]; meta: PaginationMeta }>(
        `/owners?page=${page}&limit=20${search ? `&search=${encodeURIComponent(search)}` : ''}`,
      ),
  });

  return (
    <div>
      <PageHeader title="Owners" description="Landlords and portfolio owners" />
      <div className="mb-4 max-w-sm">
        <Input placeholder="Search owners..." value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        meta={data?.meta}
        onPageChange={setPage}
        rowKey={(r) => r.id}
        columns={[
          { key: 'name', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
          { key: 'email', header: 'Email', render: (r) => r.user?.email ?? '—' },
          { key: 'phone', header: 'Phone', render: (r) => r.phone ?? '—' },
          { key: 'account', header: 'Account', render: (r) => <StatusBadge status={r.user?.status ?? 'PENDING'} /> },
        ]}
      />
    </div>
  );
}

export function TenantsPage() {
  const { page, search, setPage, setSearch } = useUrlPage();
  const { data, isLoading } = useQuery({
    queryKey: ['tenants', page, search],
    queryFn: () =>
      apiRequest<{ data: TenantRow[]; meta: PaginationMeta }>(
        `/tenants?page=${page}&limit=20${search ? `&search=${encodeURIComponent(search)}` : ''}`,
      ),
  });

  return (
    <div>
      <PageHeader title="Tenants" description="Residents, screening status, and invitations" />
      <div className="mb-4 max-w-sm">
        <Input placeholder="Search tenants..." value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        meta={data?.meta}
        onPageChange={setPage}
        rowKey={(r) => r.id}
        columns={[
          { key: 'name', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
          { key: 'email', header: 'Email', render: (r) => r.user?.email ?? '—' },
          { key: 'phone', header: 'Phone', render: (r) => r.phone ?? '—' },
          { key: 'screening', header: 'Screening', render: (r) => <StatusBadge status={r.screeningStatus} /> },
          { key: 'account', header: 'Account', render: (r) => <StatusBadge status={r.user?.status ?? 'PENDING'} /> },
        ]}
      />
    </div>
  );
}

export function VendorsPage() {
  const { page, search, setPage, setSearch } = useUrlPage();
  const { data, isLoading } = useQuery({
    queryKey: ['vendors', page, search],
    queryFn: () =>
      apiRequest<{ data: VendorRow[]; meta: PaginationMeta }>(
        `/vendors?page=${page}&limit=20${search ? `&search=${encodeURIComponent(search)}` : ''}`,
      ),
  });

  return (
    <div>
      <PageHeader title="Vendors" description="Contractors and service providers" />
      <div className="mb-4 max-w-sm">
        <Input placeholder="Search vendors..." value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <DataTable
        isLoading={isLoading}
        rows={data?.data ?? []}
        meta={data?.meta}
        onPageChange={setPage}
        rowKey={(r) => r.id}
        columns={[
          { key: 'name', header: 'Vendor', render: (r) => <span className="font-medium">{r.name}</span> },
          { key: 'category', header: 'Category', render: (r) => r.category.replace(/_/g, ' ') },
          { key: 'phone', header: 'Phone', render: (r) => r.phone ?? '—' },
          { key: 'rate', header: 'Hourly Rate', render: (r) => formatMoney(r.hourlyRate) },
          { key: 'rating', header: 'Rating', render: (r) => (r.averageRating ? `${r.averageRating} / 5` : '—') },
          { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.isActive ? 'ACTIVE' : 'DISABLED'} /> },
        ]}
      />
    </div>
  );
}
