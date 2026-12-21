# Real Estate Management ERP — Backend (Phases 1 & 2)

NestJS + TypeScript (strict mode) + PostgreSQL 16 + Prisma ORM REST API implementing:

- **Phase 1 (Foundation):** invitation-based registration, JWT auth (15-min access token + rotating 7-day `httpOnly` refresh cookie with reuse detection), single-use password reset, global RBAC (`JwtAuthGuard`, `RolesGuard`), audit logging, Swagger at `/api/docs`, and health check at `/api/v1/health`.
- **Phase 2 (Core Data):** Owners, Tenants, Properties, Units (with bulk creation and lease-reserved occupancy rules), and Documents (secure multipart uploads with magic-byte verification and a swappable `StorageService` interface).

## Prerequisites

- Node.js 20 LTS or later
- Docker & Docker Compose (or a local PostgreSQL 16 instance)

## Quick Start

1. Start PostgreSQL 16 and MailHog from the repository root:

   ```bash
   docker compose up -d
   ```

   - PostgreSQL: `localhost:5432` (creates both `realestate_erp` and `realestate_erp_test`)
   - MailHog SMTP: `localhost:1025`
   - MailHog Web UI: http://localhost:8025 (view invitation & password reset emails here in dev)

2. Configure environment variables:

   ```bash
   cd backend
   cp .env.example .env
   ```

   Update `JWT_SECRET` (minimum 32 characters in production) and `SEED_ADMIN_*` as needed.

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

## Seeded Demo Accounts (Non-Production Only)

Running `npx prisma db seed` outside production seeds the initial admin plus demo data (**2 owners, 4 properties, 20 units with mixed statuses, 5 tenants**, plus manager and accountant logins). Re-running the seed is idempotent.

| Role | Email | Password |
|---|---|---|
| `ADMIN` | `admin@realestate-erp.local` (`SEED_ADMIN_EMAIL`) | `ChangeMe123!Admin` (`SEED_ADMIN_PASSWORD`) |
| `PROPERTY_MANAGER` | `manager@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `ACCOUNTANT` | `accountant@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `OWNER` (2 properties, 8 units) | `owner1@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `OWNER` (2 properties, 12 units) | `owner2@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `TENANT` (x5) | `tenant1@realestate-erp.local` … `tenant5@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |

> Do **not** use default passwords in production. Demo data is skipped automatically when `NODE_ENV=production`.

## Money & Fee Convention

All monetary values are stored as **integers in minor units** (never floating point):

- `Unit.baseRent`: integer cents (e.g., `185000` = `$1,850.00`).
- `Property.managementFeeValue`:
  - When `managementFeeType = FIXED`: integer cents (e.g., `25000` = `$250.00`).
  - When `managementFeeType = PERCENTAGE`: basis points `0..10000` (e.g., `850` = `8.50%`).

## Document Upload Storage

- Handled through the `StorageService` interface (`src/documents/storage/storage.interface.ts`) with a `LocalDiskStorageService` implementation so S3/object storage can be swapped in later without changing business logic.
- Files are stored outside static web roots at `FILE_STORAGE_PATH` (default `./uploads`) using random UUID filenames (`<uuid>.<ext>`). Client filenames are never used in filesystem paths.
- Only `pdf`, `jpg`, `png`, and `webp` files are accepted, verified by **both** file extension and actual file header magic bytes (`src/common/utils/file-signature.util.ts`).
- Maximum upload size is enforced by `MAX_UPLOAD_SIZE_BYTES` (default `10485760` = 10 MB) in both Multer and `DocumentsService`, returning `413 Payload Too Large` when exceeded.
- Downloads are served strictly through `GET /api/v1/documents/:id/download` with JWT auth, per-entity ownership checks, verified `Content-Type`, `Content-Disposition: attachment`, and `X-Content-Type-Options: nosniff`.

## Environment Variables

| Variable | Description | Default / Example |
|---|---|---|
| `NODE_ENV` | Runtime environment (`development`, `production`, `test`) | `development` |
| `PORT` | HTTP server port | `3000` |
| `APP_URL` | Frontend base URL used in email activation/reset links | `http://localhost:5173` |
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
| `THROTTLE_TTL_MS` | Global rate-limit window (ms) | `60000` |
| `THROTTLE_LIMIT` | Global max requests per window | `100` |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | SMTP server config (MailHog in dev) | `localhost` / `1025` / `false` |
| `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` | SMTP auth and From header | `""` / `""` / `"Real Estate ERP <no-reply@realestate-erp.local>"` |
| `FILE_STORAGE_PATH` | Local directory for uploaded documents | `./uploads` |
| `MAX_UPLOAD_SIZE_BYTES` | Maximum upload file size in bytes | `10485760` (10 MB) |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | Seeded ADMIN credentials | `admin@realestate-erp.local` / `ChangeMe123!Admin` |
| `SEED_ADMIN_NAME` / `SEED_ADMIN_PHONE` | Seeded ADMIN profile | `"System Admin"` / `+10000000000` |
| `SEED_DEMO_PASSWORD` | Password for seeded non-production demo users | `DemoPass123!Erp` |

## Testing & Quality Checks

```bash
# Lint & build
npm run lint
npm run build

# Unit tests
npm test

# E2E tests (requires migrations applied to TEST_DATABASE_URL)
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
| `PATCH` | `/users/:id/status` | `ADMIN` | Disable/enable user (revokes sessions; blocks disabling `OWNER` with active properties) |
| `POST` | `/auth/activate` | Public (throttled) | Activate invited account with token + password |
| `POST` | `/auth/login` | Public (throttled) | Authenticate `ACTIVE` user; returns access token + refresh cookie |
| `POST` | `/auth/refresh` | Public (cookie, throttled) | Rotate refresh token; reuse revokes all user sessions |
| `POST` | `/auth/logout` | Authenticated | Revoke current refresh token and clear cookie |
| `POST` | `/auth/forgot-password` | Public (throttled) | Request single-use reset link (generic response) |
| `POST` | `/auth/reset-password` | Public (throttled) | Reset password and revoke all refresh tokens |
| `GET` | `/auth/me` | Authenticated | Current user profile and role |

### Phase 2 — Owners, Tenants, Properties, Units & Documents

| Method | Path | Roles | Description |
|---|---|---|---|
| `POST` | `/owners` | `ADMIN`, `PROPERTY_MANAGER` | Create owner profile + invitation in one transaction |
| `GET` | `/owners` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT`, `OWNER` (self) | Paginated/searchable owners list |
| `GET` | `/owners/:id` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT`, `OWNER` (self) | Owner profile + active properties count |
| `PATCH` | `/owners/:id` | `ADMIN`, `PROPERTY_MANAGER`, `OWNER` (self, no status change) | Update owner (409 on deactivate if active properties exist) |
| `POST` | `/tenants` | `ADMIN`, `PROPERTY_MANAGER` | Create tenant profile + invitation in one transaction |
| `GET` | `/tenants` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT`, `TENANT` (self) | Paginated/searchable tenants list (`screeningStatus` filter) |
| `GET` | `/tenants/:id` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT`, `TENANT` (self) | Tenant profile with `leaseHistory: []` placeholder |
| `PATCH` | `/tenants/:id` | `ADMIN`, `PROPERTY_MANAGER`, `TENANT` (self: `phone`/`emergencyContact` only) | Update tenant profile |
| `POST` | `/properties` | `ADMIN`, `PROPERTY_MANAGER` | Create property |
| `GET` | `/properties` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT`, `OWNER` (own) | Filtered, sorted, paginated properties list |
| `GET` | `/properties/:id` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT`, `OWNER` (own) | Property details + unit counts by status + occupancy rate |
| `PATCH` | `/properties/:id` | `ADMIN`, `PROPERTY_MANAGER` | Update property |
| `DELETE` | `/properties/:id` | `ADMIN`, `PROPERTY_MANAGER` | Soft delete (409 if property has `OCCUPIED` units) |
| `POST` | `/properties/:propertyId/units` | `ADMIN`, `PROPERTY_MANAGER` | Create unit (unique `unitNumber` among non-deleted units) |
| `POST` | `/properties/:propertyId/units/bulk` | `ADMIN`, `PROPERTY_MANAGER` | Bulk-create up to 100 units atomically (all-or-nothing) |
| `GET` | `/properties/:propertyId/units` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT`, `OWNER` (own) | Filtered (`status`, `bedrooms`, rent range), paginated units list |
| `GET` | `/units/:id` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT`, `OWNER` (own) | Unit details |
| `PATCH` | `/units/:id` | `ADMIN`, `PROPERTY_MANAGER` | Update unit (`VACANT <-> UNDER_MAINTENANCE` only; `OCCUPIED` reserved for leases) |
| `DELETE` | `/units/:id` | `ADMIN`, `PROPERTY_MANAGER` | Soft delete (409 if `OCCUPIED`; frees `unitNumber` for reuse) |
| `POST` | `/documents` | `ADMIN`, `PROPERTY_MANAGER` | Multipart upload (magic-byte verified, size-limited) |
| `GET` | `/documents?entityType=&entityId=` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT`, `OWNER` (own), `TENANT` (own) | List document metadata for an entity |
| `GET` | `/documents/:id/download` | `ADMIN`, `PROPERTY_MANAGER`, `ACCOUNTANT`, `OWNER` (own), `TENANT` (own) | Authenticated streaming download |
| `DELETE` | `/documents/:id` | `ADMIN`, `PROPERTY_MANAGER` | Delete document metadata and stored file |

## Security Notes

- Cross-owner / cross-tenant access returns **`403 Forbidden`** consistently (matching Section 7.8 of the spec); missing or soft-deleted records return `404 Not Found`.
- Raw invitation, password reset, and refresh tokens are stored as SHA-256 hashes only and never printed to logs.
- `COOKIE_SECURE` defaults to `true` in production (`NODE_ENV=production`).
- Disabling a user revokes all their refresh tokens and invalidates active access tokens immediately in `JwtStrategy`.
