# Real Estate Management ERP — Backend (Phases 1–3)

NestJS + TypeScript (strict mode) + PostgreSQL 16 + Prisma ORM REST API implementing:

- **Phase 1 (Foundation):** invitation-based registration, JWT auth (15-min access token + rotating 7-day `httpOnly` refresh cookie with reuse detection), single-use password reset, global RBAC (`JwtAuthGuard`, `RolesGuard`), audit logging, Swagger at `/api/docs`, and health check at `/api/v1/health`.
- **Phase 2 (Core Data):** Owners, Tenants, Properties, Units (with bulk creation and lease-reserved occupancy rules), and Documents (secure multipart uploads with magic-byte verification and a swappable `StorageService` interface).
- **Phase 3 (Lease Management):** Lease CRUD & state machine, PostgreSQL `btree_gist` overlap exclusion constraint, atomic activation/renewal/termination, security deposit tracking & settlement, idempotent daily lifecycle cron job + renewal reminders, on-demand PDF lease agreements, and tenant/owner/unit integrations.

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
   - MailHog Web UI: http://localhost:8025 (view invitation, reset, activation, reminder, and termination emails)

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
- **8 demo leases:** 1 `DRAFT`, 4 `ACTIVE`, 1 `EXPIRING` (within 30 days), 1 `EXPIRED`, 1 `TERMINATED` (with partial deposit refund & deduction), with unit `OCCUPIED`/`VACANT` statuses reconciled automatically to match active/expiring leases.

| Role | Email | Password |
|---|---|---|
| `ADMIN` | `admin@realestate-erp.local` (`SEED_ADMIN_EMAIL`) | `ChangeMe123!Admin` (`SEED_ADMIN_PASSWORD`) |
| `PROPERTY_MANAGER` | `manager@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `ACCOUNTANT` | `accountant@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `OWNER` (2 properties, 8 units) | `owner1@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `OWNER` (2 properties, 12 units) | `owner2@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `TENANT` (x5) | `tenant1@realestate-erp.local` … `tenant5@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |

> Do **not** use default passwords in production. Demo data is skipped automatically when `NODE_ENV=production`.

## Lease Lifecycle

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
- **Deposit handling:** created with status `HELD` on activation (Phase 4 Billing hook ready for payment confirmation). On renewal activation, the existing `Deposit` row transfers to the renewal lease (`carriedFromLeaseId` recorded, amount updated if changed). On termination, deductions are recorded as `DepositDeduction` rows and status settles to `REFUNDED`, `PARTIALLY_REFUNDED`, or `FORFEITED`.
- **Daily lifecycle job:** runs every day at `01:00` in `APP_TIMEZONE` (default `UTC`). Idempotently moves `ACTIVE` leases ending within 60 days to `EXPIRING`, sends deduplicated 60-day and 30-day reminders (`lease_reminders` unique on `(lease_id, type)`), and expires past-endDate leases while vacating units only when no other `ACTIVE`/`EXPIRING` lease exists. Trigger manually in dev/demos via `POST /api/v1/leases/jobs/run` (`ADMIN` only; disabled when `ENABLE_MANUAL_JOBS=false` / production).
- **Lease PDFs:** generated on demand via PDFKit using `src/leases/templates/lease-agreement.template.ts`, formatted with `APP_LOCALE` (default `en-US`) and `COMPANY_NAME`, streamed with `application/pdf` and `nosniff`.

## Money, Fee & Date Conventions

- All money values are **integers in minor units** (e.g., `185000` = `$1,850.00`), never floating point.
- `Property.managementFeeValue`: cents for `FIXED`, basis points `0..10000` for `PERCENTAGE` (e.g., `850` = `8.50%`).
- All lease dates (`startDate`, `endDate`, `terminatedAt`) are stored as PostgreSQL `DATE` (`YYYY-MM-DD`, zero time-of-day bugs).

## Document Upload Storage

- Swappable `StorageService` interface (`src/documents/storage/storage.interface.ts`) with `LocalDiskStorageService` rooted at `FILE_STORAGE_PATH` (default `./uploads`).
- Only `pdf`, `jpg`, `png`, and `webp` allowed, verified by extension **and** magic bytes (`src/common/utils/file-signature.util.ts`), stored under random UUID filenames, served strictly via authenticated streaming downloads.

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
| `COMPANY_NAME` | Landlord/management company name on lease PDFs | `"Real Estate Management ERP"` |
| `APP_TIMEZONE` | IANA timezone for "today" and daily lease cron job | `UTC` |
| `APP_LOCALE` | Locale used for formatting money & dates in PDFs/emails | `en-US` |
| `LEASE_MAX_FUTURE_ACTIVATION_DAYS` | Max days in future a lease `startDate` may be activated | `7` |
| `LEASE_MAX_BACKDATED_TERMINATION_DAYS` | Max days in past a lease termination may be backdated | `30` |
| `ENABLE_MANUAL_JOBS` | Enable `POST /api/v1/leases/jobs/run` | `true` (dev), `false` (prod) |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | Seeded ADMIN credentials | `admin@realestate-erp.local` / `ChangeMe123!Admin` |
| `SEED_ADMIN_NAME` / `SEED_ADMIN_PHONE` | Seeded ADMIN profile | `"System Admin"` / `+10000000000` |
| `SEED_DEMO_PASSWORD` | Password for seeded non-production demo users | `DemoPass123!Erp` |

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
| `POST` | `/leases/:id/activate` | `ADMIN`, `PROPERTY_MANAGER` | Activate lease, set unit `OCCUPIED`, create/carry deposit, email tenant |
| `POST` | `/leases/:id/renew` | `ADMIN`, `PROPERTY_MANAGER` | Create renewal `DRAFT` starting `endDate + 1` (max 1 pending) |
| `POST` | `/leases/:id/terminate` | `ADMIN`, `PROPERTY_MANAGER` | Terminate lease, settle deposit, vacate unit if unoccupied, cancel renewals |
| `GET` | `/leases/:id/pdf` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT`, `OWNER` (own), `TENANT` (own) | Stream generated lease agreement PDF |
| `POST` | `/leases/jobs/run` | `ADMIN` (disabled in prod) | Manually trigger daily lifecycle job (optional `{ date }`) |

## Security Notes

- Cross-owner / cross-tenant access returns **`403 Forbidden`** consistently (matching Section 7.8 of the spec); missing or soft-deleted records return `404 Not Found`.
- `VENDOR` and `APPLICANT` roles have no access to lease endpoints (`403 Forbidden`).
- No invoices, payments, late fees, or accounting journal entries exist in Phase 3; `LeasesService.onLeaseActivated(tx, lease)` marks the extension point for Phase 4 (Billing).
