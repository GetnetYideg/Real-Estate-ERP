# Real Estate Management ERP — Backend (Phases 1–5)

NestJS + TypeScript (strict mode) + PostgreSQL 16 + Prisma ORM REST API implementing:

- **Phase 1 (Foundation):** invitation-based registration, JWT auth (15-min access token + rotating 7-day `httpOnly` refresh cookie with reuse detection), single-use password reset, global RBAC (`JwtAuthGuard`, `RolesGuard`), audit logging, Swagger at `/api/docs`, and health check at `/api/v1/health`.
- **Phase 2 (Core Data):** Owners, Tenants, Properties, Units (with bulk creation and lease-reserved occupancy rules), and Documents (secure multipart uploads with magic-byte verification and a swappable `StorageService` interface).
- **Phase 3 (Lease Management):** Lease CRUD & state machine, PostgreSQL `btree_gist` overlap exclusion constraint, atomic activation/renewal/termination, security deposit tracking & settlement, idempotent daily lifecycle cron job + renewal reminders, on-demand PDF lease agreements, and tenant/owner/unit integrations.
- **Phase 4 (Rent & Billing):** Billing settings, PostgreSQL sequence-backed invoice/receipt numbering, idempotent daily invoice generation with proration & automatic tenant credit application, overdue & late-fee job with waiver workflow, row-locked payment recording behind `PAYMENT_RECORDER`, immutable reversals (with credit clawback) & invoice voids, deposit-invoice confirmation link, Invoice/Receipt/Statement PDFs, arrears & collection-rate reports, self-service tenant/owner endpoints, and post-commit domain events.
- **Phase 5 (Maintenance & Vendors):** Vendors (optional portal login + phone-only profiles, ratings, performance metrics), work order intake & role-scoped projections, single transition map, assignment & quotes, owner approval threshold (with EMERGENCY bypass), unit-downtime coordination with Phase 3 leases, idempotent `Expense` posting & `TENANT`-borne charge-back via `InvoiceGenerationService`, immutable cost adjustments & expense reversals, `MaintenanceSettings` & SLA/quote-expiry monitor job, maintenance cost/summary reports, and Phase 6 domain events.

## Quick Start

```bash
docker compose up -d
cd backend && cp .env.example .env
npm install
npx prisma migrate dev
npx prisma db seed
npm run start:dev
```

- API base URL: http://localhost:3000/api/v1
- Health check: http://localhost:3000/api/v1/health
- Swagger docs: http://localhost:3000/api/docs
- MailHog Web UI: http://localhost:8025

## Seeded Demo Accounts (Non-Production Only)

| Role | Email | Password |
|---|---|---|
| `ADMIN` | `admin@realestate-erp.local` (`SEED_ADMIN_EMAIL`) | `ChangeMe123!Admin` (`SEED_ADMIN_PASSWORD`) |
| `PROPERTY_MANAGER` | `manager@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `ACCOUNTANT` | `accountant@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `OWNER` (x2) | `owner1@realestate-erp.local`, `owner2@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `TENANT` (x5) | `tenant1@realestate-erp.local` … `tenant5@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `VENDOR` (portal x2 + offline x4) | `vendor1@realestate-erp.local`, `vendor2@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |

Seeded demo data includes: 2 owners, 4 properties, 20 units, 5 tenants, 8 leases, default `BillingSettings` + multi-status invoices/payments/credit, default `MaintenanceSettings`, 6 vendors, 15 work orders across all statuses and priorities (including `OWNER`, `TENANT`, and `COMPANY` cost bearers and a recurring-issue unit), quotes, ratings, and matching expenses.

## Maintenance Flow & Status Matrix

```mermaid
stateDiagram-v2
    [*] --> OPEN: POST /work-orders
    OPEN --> ASSIGNED: PATCH /work-orders/:id/assign
    ASSIGNED --> OPEN: unassign / vendor declines
    ASSIGNED --> IN_PROGRESS: start (checks owner approval threshold)
    IN_PROGRESS --> COMPLETED: POST /work-orders/:id/complete
    COMPLETED --> CLOSED: manager closes (posts vendor-submitted cost)
    COMPLETED --> IN_PROGRESS: reopen (reverses expense & unpaid charge)
    OPEN --> CANCELLED: cancel (reason required)
    ASSIGNED --> CANCELLED: cancel (reason required)
    IN_PROGRESS --> CANCELLED: cancel (restores unit downtime)
    CLOSED --> [*]
    CANCELLED --> [*]
```

| From | To | Trigger |
|---|---|---|
| `OPEN` | `ASSIGNED` | Assign active vendor |
| `ASSIGNED` | `OPEN` | Unassign / vendor declines |
| `ASSIGNED` | `IN_PROGRESS` | Vendor or manager starts (owner approval required if `estimatedCost > ownerApprovalThreshold`, unless `EMERGENCY`) |
| `IN_PROGRESS` | `COMPLETED` | Complete (staff posts `Expense` immediately; vendor submits `actualCost` for manager confirmation on `CLOSED`) |
| `COMPLETED` | `CLOSED` | Manager closes (posts `Expense` + optional tenant `OTHER` invoice if vendor completed earlier) |
| `COMPLETED` | `IN_PROGRESS` | Manager reopens (reason required; reverses `RECORDED` expense & voids unpaid tenant charge) |
| `OPEN` / `ASSIGNED` / `IN_PROGRESS` | `CANCELLED` | Cancel (reason required; restores unit downtime if applicable) |
| `CLOSED`, `CANCELLED` | none | Final states |

### Unit-Downtime Policy

- Handled via `UnitsService.setMaintenanceStatus(tx, unitId, underMaintenance, ...)` — never fights Phase 2's manual `OCCUPIED` lock.
- If `requiresUnitDowntime = true` and the unit is `VACANT`: moves to `UNDER_MAINTENANCE` on `IN_PROGRESS` (blocking Phase 3 lease creation/activation until resolved), and returns to `VACANT` on `COMPLETED`/`CANCELLED` **only when no other downtime work order on that unit is still `IN_PROGRESS`**.
- `OCCUPIED` units never change status during maintenance.
- Starting downtime on a `VACANT` unit with an `ACTIVE` lease starting within 30 days returns a warning.

### Immutable Expenses & Charge-Backs

- PostgreSQL partial unique index `expenses_work_order_id_recorded_idx` guarantees at most **one active `RECORDED` expense per work order** while preserving full `REVERSED` history on cost adjustments (`POST /work-orders/:id/adjust-cost`) and reopens.
- `costBorneBy = TENANT` calls `InvoiceGenerationService.createOtherChargeInvoiceInTx(...)` (`type: OTHER`, line type `MAINTENANCE_CHARGE`). `costBorneBy = OWNER` feeds Phase 6 owner statements; `COMPANY` is excluded from owner deductions.
- Phase 6 domain events emitted post-commit: `work_order.completed`, `expense.recorded`, `expense.reversed` (plus billing events `invoice.issued`, `invoice.voided`, `late_fee.applied`, `payment.recorded`, `payment.reversed`).

## Scheduled Jobs (`APP_TIMEZONE`, default `UTC`)

| Schedule | Service Method | Purpose | Manual Trigger (`ENABLE_MANUAL_JOBS=true`) |
|---|---|---|---|
| `01:00` daily | `LeaseLifecycleService.runDaily(date?)` | Expire/flag leases & send 60d/30d reminders | `POST /api/v1/leases/jobs/run` (`ADMIN`) |
| `02:00` daily | `InvoiceGenerationService.runDaily(date?)` | Generate due rent invoices (proration + credits) | `POST /api/v1/invoices/generate` (`ADMIN`, `ACCOUNTANT`) |
| `03:00` daily | `LateFeeService.runDaily(date?)` | Mark overdue, apply late fee once, notify | `POST /api/v1/invoices/late-fees/run` (`ADMIN`, `ACCOUNTANT`) |
| `04:00` daily | `MaintenanceMonitorService.runDaily(now?)` | SLA escalations, expire quotes, unreviewed reminders | `POST /api/v1/maintenance/jobs/run` (`ADMIN`) |

Default `MaintenanceSettings` (managed via `GET/PATCH /api/v1/maintenance/settings`, `ADMIN` only):
- `ownerApprovalThreshold`: `50000` (`$500.00`)
- `slaEmergencyHours`: `4`, `slaHighHours`: `24`, `slaMediumHours`: `72`, `slaLowHours`: `168`
- `unreviewedCompletionDays`: `7`, `tenantChargeDueDays`: `14`

## Phase 5 Endpoints & Role Matrix (prefix `/api/v1`)

| Method | Path | Roles | Description |
|---|---|---|---|
| `POST` / `POST :id/invite` / `DELETE :id` | `/vendors` | `ADMIN`, `PROPERTY_MANAGER` | Create (portal or phone-only), invite later, soft-delete (409 if open jobs) |
| `GET` / `GET :id/performance` | `/vendors` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT` | Search/filter/paginate vendors & performance metrics |
| `GET` / `PATCH` | `/vendors/:id` | Staff; `VENDOR` (own contact fields only) | Read/update vendor profile |
| `GET` | `/vendors/me/work-orders` | `VENDOR` | Assigned work orders (no owner/cost-bearer fields) |
| `POST` | `/work-orders` | `ADMIN`, `PROPERTY_MANAGER`, `TENANT` (active lease) | Create work order (`emergencyConfirmed` required for tenant emergencies) |
| `GET` / `GET :id` | `/work-orders` | All except `APPLICANT` (role-scoped) | Filtered list & detail (internal notes stripped for non-staff) |
| `PATCH` | `/work-orders/:id/assign` | `ADMIN`, `PROPERTY_MANAGER` | Assign active vendor (mismatch warns) or `null` to unassign |
| `POST` | `/work-orders/:id/quotes` | `ADMIN`, `PROPERTY_MANAGER`, `VENDOR` (assigned) | Submit vendor quote |
| `POST` | `/work-orders/:id/quotes/:quoteId/accept` | `ADMIN`, `PROPERTY_MANAGER` | Accept quote, reject competing PENDING quotes, set `estimatedCost` |
| `POST` | `/work-orders/:id/approve` | `OWNER` (own property), `ADMIN` | Approve over-threshold work order |
| `PATCH` | `/work-orders/:id/status` | `ADMIN`, `PROPERTY_MANAGER`, `VENDOR` (start/decline) | Transition status with approval & downtime rules |
| `POST` | `/work-orders/:id/comments` | Staff (internal/public), `TENANT`, `VENDOR` (public) | Add timeline comment |
| `POST` | `/work-orders/:id/complete` | `ADMIN`, `PROPERTY_MANAGER`, `VENDOR` (assigned) | Complete job (staff posts `Expense`; vendor submits cost for review) |
| `POST` | `/work-orders/:id/adjust-cost` | `ADMIN`, `ACCOUNTANT` | Reverse old `Expense`, create replacement, update unpaid tenant charge |
| `POST` | `/work-orders/:id/rate` | `TENANT` (reporter), `ADMIN`, `PROPERTY_MANAGER` | Rate vendor once after `COMPLETED`/`CLOSED` |
| `GET` | `/expenses` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER`, `OWNER` (own) | Paginated expense ledger |
| `GET` | `/reports/maintenance-cost` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER` | Cost grouped by `property`/`unit`/`category`/`vendor` |
| `GET` | `/reports/maintenance-summary` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER` | Open counts, avg assign/complete times, recurring-issue units (3+ in 90d) |
| `GET` / `PATCH` | `/maintenance/settings` | `ADMIN` | Read/update SLA & approval threshold settings |
| `POST` | `/maintenance/jobs/run` | `ADMIN` (disabled in prod) | Manually trigger SLA/quote monitor job |
| `GET` | `/tenants/me/work-orders` / `/owners/me/work-orders` | `TENANT` / `OWNER` | Scoped self-service work orders |
| `POST` / `GET` / `GET :id/download` | `/documents` (with `entityType=WORK_ORDER`) | Staff; `TENANT` (own), `VENDOR` (assigned), `OWNER` (read-only) | Work order photos & receipts |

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
