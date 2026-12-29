import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/api/client';
import { Input } from './ui/primitives';

interface SearchResponse {
  query: string;
  results: {
    properties: Array<{ id: string; name: string; city: string }>;
    units: Array<{ id: string; unitNumber: string; propertyId: string; property: { name: string } }>;
    tenants: Array<{ id: string; name: string }>;
    owners: Array<{ id: string; name: string }>;
    leases: Array<{ id: string; tenant: { name: string }; unit: { unitNumber: string } }>;
    invoices: Array<{ id: string; invoiceNumber: string; status: string }>;
    workOrders: Array<{ id: string; workOrderNumber: string; title: string }>;
  };
}

export function GlobalSearch() {
  const [term, setTerm] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(term.trim()), 250);
    return () => clearTimeout(id);
  }, [term]);

  const { data } = useQuery({
    queryKey: ['global-search', debounced],
    queryFn: () => apiRequest<SearchResponse>(`/search?q=${encodeURIComponent(debounced)}`),
    enabled: debounced.length >= 2,
  });

  const hasResults =
    data &&
    Object.values(data.results).some((arr) => arr.length > 0);

  return (
    <div className="relative w-full max-w-xs sm:max-w-sm">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        aria-label="Global search"
        placeholder="Search properties, units, invoices..."
        value={term}
        onChange={(e) => {
          setTerm(e.target.value);
          setOpen(true);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 180)}
        className="pl-8"
      />
      {open && debounced.length >= 2 && data && (
        <div className="absolute left-0 right-0 top-11 z-50 max-h-80 overflow-y-auto rounded-lg border bg-card p-2 shadow-lg text-xs">
          {!hasResults ? (
            <p className="p-3 text-center text-muted-foreground">No matches for "{debounced}".</p>
          ) : (
            <div className="space-y-2">
              {data.results.properties.map((p) => (
                <Link key={p.id} to="/staff/properties" className="block rounded px-2 py-1.5 hover:bg-accent">
                  <span className="font-medium">Property:</span> {p.name} ({p.city})
                </Link>
              ))}
              {data.results.tenants.map((t) => (
                <Link key={t.id} to="/staff/tenants" className="block rounded px-2 py-1.5 hover:bg-accent">
                  <span className="font-medium">Tenant:</span> {t.name}
                </Link>
              ))}
              {data.results.owners.map((o) => (
                <Link key={o.id} to="/staff/owners" className="block rounded px-2 py-1.5 hover:bg-accent">
                  <span className="font-medium">Owner:</span> {o.name}
                </Link>
              ))}
              {data.results.invoices.map((i) => (
                <Link key={i.id} to="/staff/billing" className="block rounded px-2 py-1.5 hover:bg-accent">
                  <span className="font-medium">Invoice:</span> {i.invoiceNumber} ({i.status})
                </Link>
              ))}
              {data.results.workOrders.map((w) => (
                <Link key={w.id} to="/staff/maintenance" className="block rounded px-2 py-1.5 hover:bg-accent">
                  <span className="font-medium">Work Order:</span> {w.workOrderNumber} — {w.title}
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
