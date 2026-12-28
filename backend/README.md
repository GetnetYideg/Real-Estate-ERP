# Real Estate Management ERP — Backend (Phases 1–7)

NestJS + TypeScript (strict mode) + PostgreSQL 16 + Prisma ORM REST API implementing:

- **Phase 1 (Foundation):** invitation-based registration, JWT auth (15-min access + rotating 7-day `httpOnly` refresh cookie), single-use password reset, global RBAC, audit logging, Swagger at `/api/docs`, `/api/v1/health`.
- **Phase 2 (Core Data):** Owners, Tenants, Properties, Units, Documents (magic-byte verified, swappable `StorageService`).
- **Phase 3 (Leases):** CRUD & state machine, `btree_gist` overlap exclusion, activation/renewal/termination, deposits, daily lifecycle job, lease PDFs.
- **Phase 4 (Billing):** Settings, PostgreSQL sequences, idempotent invoices w/ proration & credits, late-fee job, row-locked payments (`PAYMENT_RECORDER`), reversals & voids, PDFs, arrears & collection-rate reports.
- **Phase 5 (Maintenance & Vendors):** Vendors (portal + phone-only), work orders, quotes, owner approval threshold (`EMERGENCY` bypass), unit downtime, immutable `Expense` ledger & tenant charge-backs, SLA monitor job, cost/summary reports.
- **Phase 6 (Accounting & Owner Payouts):** Double-entry chart of accounts, append-only PostgreSQL-guarded ledger, idempotent event subscribers, reconciliation job, fiscal periods, cash-basis owner statements w/ partial-unique source links, row-locked payouts & reversals, statement PDFs, 7 financial reports (`?format=csv`).
- **Phase 7 (Dashboard & Reports — Read-Only Analytics):** Single-source KPI definitions ([docs/kpis.md](../docs/kpis.md)), role-aware `/dashboard/summary`, zero-filled `/dashboard/trends`, prioritized `/dashboard/attention`, `/dashboard/properties`, `/dashboard/activity`, consolidated reports (`occupancy`, `rent-roll`, `lease-expiry`, `tenant-payment-behavior`, `vendor-performance`, `expenses-by-category`, `owner-summary`), safe streaming CSV (UTF-8 BOM + formula-injection neutralization + row cap), PDF templates (`rent-roll`, `owner-summary`, `arrears`), scoped 60s TTL cache, `/reports/health` live consistency checks, `DashboardSettings`, and standalone large-dataset benchmark script.

## Quick Start

```bash
docker compose up -d
cd backend && cp .env.example .env
npm install
npx prisma migrate dev
npx prisma db seed
npm run start:dev
```

- API: `http://localhost:3000/api/v1` | Health: `/api/v1/health` | Swagger: `/api/docs` | MailHog: `http://localhost:8025`

## Seeded Demo Accounts (Non-Production Only)

| Role | Email | Password |
|---|---|---|
| `ADMIN` | `admin@realestate-erp.local` | `ChangeMe123!Admin` |
| `PROPERTY_MANAGER` | `manager@realestate-erp.local` | `DemoPass123!Erp` |
| `ACCOUNTANT` | `accountant@realestate-erp.local` | `DemoPass123!Erp` |
| `OWNER` (x2) | `owner1@realestate-erp.local`, `owner2@realestate-erp.local` | `DemoPass123!Erp` |
| `TENANT` (x5) | `tenant1@realestate-erp.local` … `tenant5@realestate-erp.local` | `DemoPass123!Erp` |
| `VENDOR` (portal x2 + offline x4) | `vendor1@realestate-erp.local`, `vendor2@realestate-erp.local` | `DemoPass123!Erp` |

## KPI Definitions & Role Matrix

Full formulas, numerators, denominators, rounding (`BigInt` half-up to 2 decimal places; `null` on division by zero), and exclusions live in [docs/kpis.md](docs/kpis.md) and [src/reports/kpi-definitions.ts](src/reports/kpi-definitions.ts).

### `/dashboard/summary` Role / Field Matrix

Envelope: `{ data, meta: { from, to, asOf, generatedAt, scope } }`. Each role uses its own response builder — restricted fields are never constructed.

| Role | Returned Fields | Excluded |
|---|---|---|
| `ADMIN` / `ACCOUNTANT` | Occupancy, rent collection, overdue, open work orders (+ emergency), expiring leases (30/60/90), `finance` (`ownerFundsPayable`, `companyManagementFeeIncome`, `cashBalance`, unpaid statements) | — |
| `PROPERTY_MANAGER` | Operational cards only (occupancy, rent collection, overdue, work orders, expiring leases) | `finance`, company income, ledger, trial balance, income statement, balance sheet, owner funds |
| `OWNER` | Own properties only: occupancy, rent collected (month & YTD), owner expenses, latest finalized/paid statement, next unpaid payout, open work orders, expiring leases | Other owners, drafts, company ledger, tenant payment behavior |
| `TENANT` | Current lease, balance, credit, next due invoice, open requests | All portfolio/owner/vendor data |
| `VENDOR` | Jobs by status, upcoming scheduled jobs, rating | Cost-bearer, owner, rent/billing |
| `APPLICANT` | `403 Forbidden` | Everything |

## Phase 7 Endpoints & Roles (prefix `/api/v1`)

| Method | Path | Roles | Formats |
|---|---|---|---|
| `GET` / `PATCH` | `/dashboard/settings` | `ADMIN` | JSON |
| `GET` | `/dashboard/summary` | All except `APPLICANT` (role-scoped) | JSON |
| `GET` | `/dashboard/trends` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER`, `OWNER` | JSON |
| `GET` | `/dashboard/attention` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER` | JSON |
| `GET` | `/dashboard/properties` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER`, `OWNER` (own) | JSON |
| `GET` | `/dashboard/activity` | All except `APPLICANT` (role-scoped) | JSON |
| `GET` | `/reports/occupancy` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER`, `OWNER` (own) | JSON, CSV |
| `GET` | `/reports/rent-roll` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER`, `OWNER` (own) | JSON, CSV, PDF |
| `GET` | `/reports/lease-expiry` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER`, `OWNER` (own) | JSON, CSV |
| `GET` | `/reports/tenant-payment-behavior` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER` | JSON, CSV |
| `GET` | `/reports/vendor-performance` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER` | JSON, CSV |
| `GET` | `/reports/expenses-by-category` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER`, `OWNER` (own) | JSON, CSV |
| `GET` | `/reports/owner-summary` | `ADMIN`, `ACCOUNTANT`, `OWNER` (own) | JSON, CSV, PDF |
| `GET` | `/reports/arrears/export` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER` | CSV, PDF |
| `GET` | `/reports/health` | `ADMIN`, `ACCOUNTANT` | JSON |

Phase 6 financial reports (`trial-balance`, `income-statement`, `balance-sheet`, `receivables`, `owner-funds`) are now tightened to **`ADMIN`, `ACCOUNTANT` only** (removing `PROPERTY_MANAGER`).

## Caching, CSV Safety & Large-Dataset Benchmark

- **Caching:** In-memory TTL cache ([dashboard-cache.service.ts](src/reports/dashboard-cache.service.ts)), default `DASHBOARD_CACHE_TTL_MS=60000`, FIFO max-500 eviction. Keys include `endpoint | role | userId | ownerId | propertyId | from | to | asOf | metric`.
- **CSV safety:** [csv.util.ts](src/common/utils/csv.util.ts) emits UTF-8 BOM (`\uFEFF`), neutralizes formula injection (`=`, `+`, `-`, `@`, tab, CR) on string cells while keeping numeric values unprefixed, streams via Node `Readable`, enforces `DashboardSettings.exportRowCap`, and writes `REPORT_EXPORTED` audit entries.
- **Indexes (Phase 7 migration):** composite indexes on `leases(status, end_date, start_date)`, `invoices(status, due_date, type)`, `invoices(issue_date, type, status)`, `payments(status, paid_at)`, `work_orders(property_id, status, priority, created_at)`, `work_orders(unit_id, category, created_at)`, `expenses(status, cost_borne_by, expense_date)`, and `audit_logs(created_at, action)`. No materialized view/snapshot table added yet.
- **Benchmark script (separate from default seed):**
  ```bash
  # Requires PostgreSQL running with migrations applied
  npx ts-node scripts/seed-large-dataset.ts
  ```
  Generates ~50 properties, 2,000 units, 5,000 leases, 60,000 invoices, 60,000 payments, and 10,000 work orders. Live `EXPLAIN ANALYZE` timings are pending PostgreSQL startup in this environment (targets: dashboard summary `< 300ms`, reports `< 2s`).

## Testing & Verification

```bash
npm run lint
npm run build
npx tsc --noEmit
npm test

# E2E (requires PostgreSQL running with migrations applied to TEST_DATABASE_URL)
DATABASE_URL="$TEST_DATABASE_URL" npx prisma migrate deploy
npm run test:e2e
```
