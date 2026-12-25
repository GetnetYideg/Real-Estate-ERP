# Real Estate Management ERP — Backend (Phases 1–4)

NestJS + TypeScript (strict mode) + PostgreSQL 16 + Prisma ORM REST API implementing:

- **Phase 1 (Foundation):** invitation-based registration, JWT auth (15-min access token + rotating 7-day `httpOnly` refresh cookie with reuse detection), single-use password reset, global RBAC (`JwtAuthGuard`, `RolesGuard`), audit logging, Swagger at `/api/docs`, and health check at `/api/v1/health`.
- **Phase 2 (Core Data):** Owners, Tenants, Properties, Units (with bulk creation and lease-reserved occupancy rules), and Documents (secure multipart uploads with magic-byte verification and a swappable `StorageService` interface).
- **Phase 3 (Lease Management):** Lease CRUD & state machine, PostgreSQL `btree_gist` overlap exclusion constraint, atomic activation/renewal/termination, security deposit tracking & settlement, idempotent daily lifecycle cron job + renewal reminders, on-demand PDF lease agreements, and tenant/owner/unit integrations.
- **Phase 4 (Rent & Billing):** Billing settings, PostgreSQL sequence-backed invoice/receipt numbering, idempotent daily invoice generation with proration & automatic tenant credit application, overdue & late-fee job with waiver workflow, row-locked payment recording behind a pluggable `PaymentRecorder` interface, immutable reversals (with credit clawback) & invoice voids, deposit-invoice confirmation link, Invoice/Receipt/Statement PDFs, arrears & collection-rate reports, self-service tenant/owner endpoints, and post-commit domain events for Phase 6.

## Prerequisites

- Node.js 20 LTS or later
- Docker & Docker Compose (or a local PostgreSQL 16 instance with `btree_gist` extension available — included in standard Postgres 16)

## Quick Start

1. Start PostgreSQL 16 and MailHog from the repository root:

   ```bash
   docker compose up -d
   ```

   - PostgreSQL: `localhost:5432` (creates both `realestate_erp` and `realestate_erp_test`)
   - MailHog SMTP: `localhost:1025`
   - MailHog Web UI: http://localhost:8025 (view invitation, reset, lease, invoice, overdue, and receipt emails)

2. Configure environment variables:

   ```bash
   cd backend
   cp .env.example .env
   ```

3. Install dependencies, run migrations, and seed the database:

   ```bash
   npm install
   npx prisma migrate dev
   npx prisma db seed
   ```

4. Start the API in development mode:

   ```bash
   npm run start:dev
   ```

   - API base URL: http://localhost:3000/api/v1
   - Health check: http://localhost:3000/api/v1/health
   - Swagger docs: http://localhost:3000/api/docs

## Seeded Demo Accounts & Data (Non-Production Only)

Running `npx prisma db seed` outside production seeds:
- **2 owners, 4 properties, 20 units, 5 tenants** (+ manager & accountant accounts)
- **8 demo leases:** 1 `DRAFT`, 4 `ACTIVE`, 1 `EXPIRING` (within 30 days), 1 `EXPIRED`, 1 `TERMINATED`, with unit statuses reconciled automatically.
- **Billing demo data:** default `BillingSettings` row, multi-month invoices covering `PAID`, `PARTIALLY_PAID`, `ISSUED`, `OVERDUE` (with `LATE_FEE` line), and `VOID`, completed payments with receipt numbers, and one tenant with an available `TenantCredit` balance (PostgreSQL sequences aligned with `setval`).

| Role | Email | Password |
|---|---|---|
| `ADMIN` | `admin@realestate-erp.local` (`SEED_ADMIN_EMAIL`) | `ChangeMe123!Admin` (`SEED_ADMIN_PASSWORD`) |
| `PROPERTY_MANAGER` | `manager@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `ACCOUNTANT` | `accountant@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `OWNER` (2 properties, 8 units) | `owner1@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `OWNER` (2 properties, 12 units) | `owner2@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `TENANT` (x5) | `tenant1@realestate-erp.local` … `tenant5@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |

> Do **not** use default passwords in production. Demo data is skipped automatically when `NODE_ENV=production`.

## Lease & Billing Flows

### Lease Lifecycle

```mermaid
stateDiagram-v2
    [*] --> DRAFT: POST /leases (or /renew)
    DRAFT --> ACTIVE: POST /leases/:id/activate
    ACTIVE --> EXPIRING: Daily job (endDate <= 60 days)
    ACTIVE --> TERMINATED: POST /leases/:id/terminate
    EXPIRING --> TERMINATED: POST /leases/:id/terminate
    ACTIVE --> EXPIRED: Daily job (endDate passed)
    EXPIRING --> EXPIRED: Daily job (endDate passed)
    EXPIRED --> [*]
    TERMINATED --> [*]
```

- **Overlap protection:** enforced both inside the transaction (`SELECT ... FOR UPDATE` + overlap query) and in PostgreSQL via a GiST exclusion constraint (`btree_gist`) on `(unit_id, daterange(start_date, end_date, '[]')) WHERE status IN ('ACTIVE', 'EXPIRING')`. Adjacent leases (`2027-01-31` → `2027-02-01`) are allowed; `DRAFT` leases never block.
- **Deposit handling:** non-renewal lease activation creates the `Deposit` with status `PENDING` (`paidAt: null`) and issues a `DEPOSIT` invoice (`dueDate = lease.startDate`). Paying the deposit invoice transitions the `Deposit` to `HELD` and sets `paidAt`. On renewal activation, the existing `Deposit` transfers to the renewal lease (`carriedFromLeaseId` recorded). Termination rejects deductions or refunds exceeding the actual paid deposit amount.

### Rent & Billing Flow

```mermaid
flowchart LR
    A[Lease Activated] --> B[DEPOSIT Invoice + Optional First RENT Invoice]
    C["Daily Cron 02:00 (InvoiceGenerationService)"] --> D[RENT Invoice + Auto-Apply TenantCredit]
    B --> E[ISSUED]
    D --> E
    E -->|"Partial payment (row-locked)"| F[PARTIALLY_PAID]
    E -->|"Full payment / overpayment -> TenantCredit"| G[PAID]
    F -->|Remaining payment| G
    E -->|"03:00 LateFeeService (past due + grace)"| H[OVERDUE + LATE_FEE line]
    F -->|"03:00 LateFeeService (past due + grace)"| H
    H -->|Payment / Waiver| F
    H -->|Full payment| G
    E -->|"Void (no completed payments)"| I[VOID]
    H -->|"Void (no completed payments)"| I
    G -->|"Payment reversal (restores balance & claws back credit)"| E
```

### Invoice Status Transition Matrix

| From | To | Trigger |
|---|---|---|
| `ISSUED` | `PARTIALLY_PAID` | Partial payment |
| `ISSUED` / `PARTIALLY_PAID` | `PAID` | Balance reaches zero |
| `ISSUED` / `PARTIALLY_PAID` | `OVERDUE` | Late-fee job (past `dueDate + gracePeriodDays`) |
| `OVERDUE` | `PARTIALLY_PAID` / `PAID` | Payment or late-fee waiver |
| `PAID` / `PARTIALLY_PAID` / `OVERDUE` | Recomputed state | Payment reversal (recomputed from balance & due date) |
| `ISSUED` / `OVERDUE` (no completed payments) | `VOID` | `POST /invoices/:id/void` |
| `VOID` | none | Final state |

### Proration & Late-Fee Formulas (Round Half Up)

All monetary math uses integer minor units (cents) and `BigInt` half-up rounding (`src/common/utils/money.util.ts`) — never floats.

- **Proration (partial start/end month):**
  `round_half_up(monthlyRent * occupiedDays / daysInMonth)`
  - *Example (leap February 2028, 29 days):* Lease starts `2028-02-15`, ends `2028-02-29` (`15` occupied days inclusive), monthly rent `$2,900.00` (`290000` cents): `round_half_up(290000 * 15 / 29) = 150000` cents (`$1,500.00`), emitted with an `InvoiceLine` of type `PRORATION`.
- **Late fee (applied once per overdue non-exempt invoice):**
  - `FLAT`: `min(lateFeeValue, lateFeeCap)` (if cap set).
  - `PERCENTAGE` (basis points `0..10000`): `min(round_half_up(unpaidBalance * lateFeeValue / 10000), lateFeeCap)` where `unpaidBalance` is the invoice balance at the time the job runs.
  - *Example:* Unpaid balance `$1,500.00` (`150000`), `5.00%` (`500` bps), cap `$150.00` (`15000`): `round_half_up(150000 * 500 / 10000) = 7500` cents (`$75.00`). If balance were `$4,000.00`, `5% = $200.00` is capped at `$150.00`.
  - Deposit invoices are exempt by default (`exemptDepositFromLateFee: true`); `VOID` invoices are never charged late fees.

### Scheduled Jobs (`APP_TIMEZONE`, default `UTC`)

| Schedule | Service Method | Purpose | Manual Trigger (`ENABLE_MANUAL_JOBS=true`) |
|---|---|---|---|
| `01:00` daily | `LeaseLifecycleService.runDaily(date?)` | Move leases to `EXPIRING`/`EXPIRED`, send deduplicated 60d/30d reminders | `POST /api/v1/leases/jobs/run` (`ADMIN`) |
| `02:00` daily | `InvoiceGenerationService.runDaily(date?)` | Catch up & generate due rent invoices (with proration & credit auto-apply) | `POST /api/v1/invoices/generate` (`ADMIN`, `ACCOUNTANT`) |
| `03:00` daily | `LateFeeService.runDaily(date?)` | Mark overdue past grace period, apply one-time late fee, send notice once | `POST /api/v1/invoices/late-fees/run` (`ADMIN`, `ACCOUNTANT`) |

## Money, Numbering, Events & Date Conventions

- **Money:** integer minor units (e.g., `185000` = `$1,850.00`). Percentages use basis points `0..10000` (`850` = `8.50%`).
- **Numbering:** PostgreSQL sequences `invoice_number_seq` (`INV-YYYY-000001`) and `receipt_number_seq` (`RCP-YYYY-000001`) guarantee uniqueness and concurrency safety (gap-tolerant).
- **Online payments note:** Tenants cannot record payments directly yet (online payment gateway integration is out of scope for Phase 4). Payment recording is isolated behind the `PAYMENT_RECORDER` (`PaymentRecorder`) interface so a Stripe/gateway adapter can be plugged in later.
- **Domain events (Phase 6 hook):** `@nestjs/event-emitter` emits `invoice.issued`, `invoice.voided`, `late_fee.applied`, `payment.recorded`, and `payment.reversed` strictly **after** transaction commit. No accounting journal entries are created in Phase 4.
- **Dates:** calendar dates stored as PostgreSQL `DATE` (`YYYY-MM-DD`, no time-of-day bugs).

## Document Upload Storage

- Swappable `StorageService` interface (`src/documents/storage/storage.interface.ts`) with `LocalDiskStorageService` rooted at `FILE_STORAGE_PATH` (default `./uploads`).
- Only `pdf`, `jpg`, `png`, and `webp` allowed, verified by extension **and** magic bytes, stored under random UUID filenames, served strictly via authenticated streaming downloads.

## Environment Variables

| Variable | Description | Default / Example |
|---|---|---|
| `NODE_ENV` | Runtime environment (`development`, `production`, `test`) | `development` |
| `PORT` | HTTP server port | `3000` |
| `APP_URL` | Frontend base URL used in email links | `http://localhost:5173` |
| `CORS_ORIGINS` | Comma-separated allowed CORS origins | `http://localhost:5173,http://localhost:3000` |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://postgres:postgres@localhost:5432/realestate_erp?schema=public` |
| `TEST_DATABASE_URL` | Dedicated PostgreSQL database for e2e tests | `postgresql://postgres:postgres@localhost:5432/realestate_erp_test?schema=public` |
| `JWT_SECRET` | Secret for signing access JWTs (required; ≥32 chars in prod) | — |
| `JWT_EXPIRES_IN` | Access token lifetime | `15m` |
| `JWT_REFRESH_EXPIRES_DAYS` | Refresh token lifetime (days) | `7` |
| `COOKIE_SECURE` | Set `Secure` attribute on refresh cookie (`true` in prod) | `false` in dev, `true` in prod |
| `COOKIE_NAME` | Refresh token cookie name | `refresh_token` |
| `INVITATION_EXPIRES_HOURS` | Invitation token lifetime (hours) | `48` |
| `PASSWORD_RESET_EXPIRES_MINUTES` | Password reset token lifetime (minutes) | `60` |
| `THROTTLE_TTL_MS` / `THROTTLE_LIMIT` | Global rate-limit window (ms) / limit | `60000` / `100` |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | SMTP server config (MailHog in dev) | `localhost` / `1025` / `false` |
| `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` | SMTP auth and From header | `""` / `""` / `"Real Estate ERP <no-reply@realestate-erp.local>"` |
| `FILE_STORAGE_PATH` | Local directory for uploaded documents | `./uploads` |
| `MAX_UPLOAD_SIZE_BYTES` | Maximum upload file size in bytes | `10485760` (10 MB) |
| `COMPANY_NAME` | Landlord/management company name on PDFs | `"Real Estate Management ERP"` |
| `APP_TIMEZONE` | IANA timezone for "today" and all daily cron jobs | `UTC` |
| `APP_LOCALE` | Locale used for formatting money & dates in PDFs/emails | `en-US` |
| `LEASE_MAX_FUTURE_ACTIVATION_DAYS` | Max days in future a lease `startDate` may be activated | `7` |
| `LEASE_MAX_BACKDATED_TERMINATION_DAYS` | Max days in past a lease termination may be backdated | `30` |
| `ENABLE_MANUAL_JOBS` | Enable manual job endpoints (lease, invoice, late-fee) | `true` (dev), `false` (prod) |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | Seeded ADMIN credentials | `admin@realestate-erp.local` / `ChangeMe123!Admin` |
| `SEED_ADMIN_NAME` / `SEED_ADMIN_PHONE` | Seeded ADMIN profile | `"System Admin"` / `+10000000000` |
| `SEED_DEMO_PASSWORD` | Password for seeded non-production demo users | `DemoPass123!Erp` |

> Billing policy values (`gracePeriodDays`, `lateFeeType`, `lateFeeValue`, `lateFeeCap`, `invoiceLeadDays`, `currency`, number prefixes, deposit exemption, overpayment-as-credit) live in the `billing_settings` database table and are managed via `GET/PATCH /api/v1/billing/settings` (`ADMIN` only).

## Testing & Quality Checks

```bash
npm run lint
npm run build
npm test

# E2E tests (requires PostgreSQL running with migrations applied to TEST_DATABASE_URL)
DATABASE_URL="$TEST_DATABASE_URL" npx prisma migrate deploy
npm run test:e2e
```

## Endpoints & Role Matrix

All endpoints are prefixed with `/api/v1`. Every route requires a valid JWT unless marked `Public`.

### Phase 1 — Health, Auth & Users

| Method | Path | Roles | Description |
|---|---|---|---|
| `GET` | `/health` | Public | API and database health check |
| `POST` | `/users/invite` | `ADMIN`, `PROPERTY_MANAGER` (role-limited) | Create `PENDING` user, profile, hashed invitation, audit log |
| `POST` | `/users/:id/resend-invitation` | `ADMIN`, `PROPERTY_MANAGER` (role-limited) | Revoke old tokens and send a fresh invitation |
| `PATCH` | `/users/:id/status` | `ADMIN` | Disable/enable user (blocks disabling `OWNER` with active properties) |
| `POST` | `/auth/activate` | Public (throttled) | Activate invited account |
| `POST` | `/auth/login` | Public (throttled) | Authenticate `ACTIVE` user; access token + refresh cookie |
| `POST` | `/auth/refresh` | Public (cookie, throttled) | Rotate refresh token; reuse revokes all sessions |
| `POST` | `/auth/logout` | Authenticated | Revoke current refresh token |
| `POST` | `/auth/forgot-password` / `/auth/reset-password` | Public (throttled) | Single-use password reset flow |
| `GET` | `/auth/me` | Authenticated | Current user profile and role |

### Phase 2 — Owners, Tenants, Properties, Units & Documents

| Method | Path | Roles | Description |
|---|---|---|---|
| `POST` / `GET` / `GET :id` / `PATCH :id` | `/owners` | `ADMIN`, `PROPERTY_MANAGER`; `ACCOUNTANT` read-only; `OWNER` self | Owner CRUD + atomic invitation + active-property deactivation guard |
| `GET` | `/owners/me/leases` | `OWNER` | Read-only leases on authenticated owner's properties |
| `POST` / `GET` / `GET :id` / `PATCH :id` | `/tenants` | `ADMIN`, `PROPERTY_MANAGER`; `ACCOUNTANT` read-only; `TENANT` self (limited edit) | Tenant CRUD + atomic invitation + live `leaseHistory` |
| `GET` | `/tenants/me/leases` | `TENANT` | Read-only leases belonging to authenticated tenant |
| `POST` / `GET` / `GET :id` / `PATCH :id` / `DELETE :id` | `/properties` | `ADMIN`, `PROPERTY_MANAGER`; `ACCOUNTANT` read-only; `OWNER` own | Property CRUD, occupancy rate, soft delete (409 if occupied units) |
| `POST` / `POST bulk` / `GET` | `/properties/:propertyId/units` | `ADMIN`, `PROPERTY_MANAGER`; `ACCOUNTANT` read-only; `OWNER` own | Unit creation (up to 100 bulk atomic) & filtered listing |
| `GET` / `PATCH` / `DELETE` | `/units/:id` | `ADMIN`, `PROPERTY_MANAGER`; `ACCOUNTANT` read-only; `OWNER` own | Unit details (includes `currentLease`), updates, soft delete |
| `POST` / `GET` / `GET :id/download` / `DELETE :id` | `/documents` | Staff manage; `ACCOUNTANT`/`OWNER`/`TENANT` read-only (scoped) | Secure multipart uploads & streaming downloads |

### Phase 3 — Leases & Lifecycle

| Method | Path | Roles | Description |
|---|---|---|---|
| `POST` | `/leases` | `ADMIN`, `PROPERTY_MANAGER` | Create a `DRAFT` lease |
| `GET` | `/leases` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT`, `OWNER` (own), `TENANT` (own) | Filtered, sorted, paginated lease list |
| `GET` | `/leases/:id` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT`, `OWNER` (own), `TENANT` (own) | Lease details with unit, property, tenant, deposit |
| `PATCH` | `/leases/:id` | `ADMIN`, `PROPERTY_MANAGER` | `DRAFT`: all fields; `ACTIVE`/`EXPIRING`: `terms` only; final: 409 |
| `DELETE` | `/leases/:id` | `ADMIN`, `PROPERTY_MANAGER` | Hard-delete `DRAFT` lease (audit snapshot retained) |
| `POST` | `/leases/:id/activate` | `ADMIN`, `PROPERTY_MANAGER` | Activate lease, set unit `OCCUPIED`, create `PENDING` deposit + `DEPOSIT` invoice |
| `POST` | `/leases/:id/renew` | `ADMIN`, `PROPERTY_MANAGER` | Create renewal `DRAFT` starting `endDate + 1` (max 1 pending) |
| `POST` | `/leases/:id/terminate` | `ADMIN`, `PROPERTY_MANAGER` | Terminate lease, settle paid deposit, vacate unit if unoccupied, cancel renewals |
| `GET` | `/leases/:id/pdf` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT`, `OWNER` (own), `TENANT` (own) | Stream generated lease agreement PDF |
| `POST` | `/leases/jobs/run` | `ADMIN` (disabled in prod) | Manually trigger daily lifecycle job (optional `{ date }`) |

### Phase 4 — Rent & Billing

| Method | Path | Roles | Description |
|---|---|---|---|
| `GET` / `PATCH` | `/billing/settings` | `ADMIN` | Read/update global billing policy (audited; does not alter existing invoices) |
| `GET` | `/invoices` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER`, `OWNER` (own), `TENANT` (own) | Paginated, filtered, sorted invoices |
| `GET` | `/invoices/:id` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER`, `OWNER` (own), `TENANT` (own) | Invoice details with lines, payments, lease summary |
| `GET` | `/invoices/:id/pdf` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER`, `OWNER` (own), `TENANT` (own) | Stream invoice PDF |
| `POST` | `/invoices/generate` | `ADMIN`, `ACCOUNTANT` (disabled in prod) | Manually trigger idempotent invoice generation job |
| `POST` | `/invoices/late-fees/run` | `ADMIN`, `ACCOUNTANT` (disabled in prod) | Manually trigger idempotent late-fee & overdue job |
| `POST` | `/invoices/:id/payments` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT` | Record payment (row-locked, credit on overpayment, deposit `PENDING`→`HELD`) |
| `POST` | `/invoices/:id/void` | `ADMIN`, `ACCOUNTANT` | Void unpaid invoice (requires reason) |
| `POST` | `/invoices/:id/waive-late-fee` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT` | Waive late fee & recalculate totals (requires reason) |
| `GET` | `/payments` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER`, `OWNER` (own), `TENANT` (own) | Paginated, filtered payments |
| `GET` | `/payments/:id/receipt` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER`, `OWNER` (own), `TENANT` (own) | Stream payment receipt PDF |
| `POST` | `/payments/:id/reverse` | `ADMIN`, `ACCOUNTANT` | Reverse completed payment, restore balance, claw back credit |
| `GET` | `/reports/arrears` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER` | Overdue balances grouped by tenant & aging buckets |
| `GET` | `/reports/collection-rate?month=YYYY-MM` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER` | Billed vs collected rent, overall and per property |
| `GET` | `/tenants/me/invoices` | `TENANT` | Own invoices |
| `GET` | `/tenants/me/payments` | `TENANT` | Own payments |
| `GET` | `/tenants/me/balance` | `TENANT` | Total owed, available credit, and net balance |
| `GET` | `/tenants/:id/statement?from=&to=&format=` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER`, `OWNER` (shared), `TENANT` (own) | Running-balance statement (`json` default, or `pdf`) |
| `GET` | `/owners/me/payments` | `OWNER` | Read-only payments on own properties |

## Security Notes

- Cross-owner / cross-tenant access returns **`403 Forbidden`** consistently (matching Section 7.8 of the spec); missing or soft-deleted records return `404 Not Found`.
- `VENDOR` and `APPLICANT` roles have no access to lease or billing endpoints (`403 Forbidden`).
- Financial records (`Invoice`, `Payment`, `TenantCredit`) are immutable — corrections occur strictly via `void`, `reverse`, and `waive-late-fee` endpoints with mandatory reasons and audit trails.
- No accounting journal entries, ledgers, owner payouts, or maintenance work orders exist in Phase 4.
