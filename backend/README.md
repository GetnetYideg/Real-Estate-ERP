# Real Estate Management ERP — Backend (Phase 1 Foundation)

NestJS + TypeScript (strict mode) + PostgreSQL 16 + Prisma ORM REST API implementing Phase 1:

- Invitation-based user registration (`PENDING` → email link → `ACTIVE`)
- JWT authentication (15-min access token + rotating 7-day `httpOnly` refresh cookie with reuse detection)
- Single-use, time-limited password reset flow
- Global RBAC (`JwtAuthGuard`, `RolesGuard`, `@Public()`, `@Roles()`, `@CurrentUser()`)
- Audit logging for auth, invitation, and user status actions
- Security hardening: `argon2id`, SHA-256 hashed tokens, `helmet`, strict CORS, global `ValidationPipe`, `@nestjs/throttler`
- Swagger UI at `/api/docs` and health check at `/api/v1/health`

## Prerequisites

- Node.js 20 LTS or later
- Docker & Docker Compose (for PostgreSQL 16 and MailHog)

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

3. Install dependencies, run migrations, and seed the initial admin:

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

## Seeded Development Admin Login

From the defaults in `.env.example` (override in `.env` before running `npx prisma db seed`):

- **Email:** `admin@realestate-erp.local`
- **Password:** `ChangeMe123!Admin`

> Do **not** use these defaults in production.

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
| `SMTP_HOST` | SMTP host (`localhost` for MailHog) | `localhost` |
| `SMTP_PORT` | SMTP port (`1025` for MailHog) | `1025` |
| `SMTP_SECURE` | Use TLS for SMTP | `false` |
| `SMTP_USER` | SMTP username (optional) | `""` |
| `SMTP_PASS` | SMTP password (optional) | `""` |
| `SMTP_FROM` | From header for outgoing emails | `Real Estate ERP <no-reply@realestate-erp.local>` |
| `SEED_ADMIN_EMAIL` | Seeded ADMIN email | `admin@realestate-erp.local` |
| `SEED_ADMIN_PASSWORD` | Seeded ADMIN password (≥10 chars) | `ChangeMe123!Admin` |
| `SEED_ADMIN_NAME` | Seeded ADMIN display name | `System Admin` |
| `SEED_ADMIN_PHONE` | Seeded ADMIN phone (optional) | `+10000000000` |

## Testing & Quality Checks

```bash
# Lint & build
npm run lint
npm run build

# Unit tests
npm test

# E2E tests (requires PostgreSQL running with migrations applied to TEST_DATABASE_URL)
DATABASE_URL="$TEST_DATABASE_URL" npx prisma migrate deploy
npm run test:e2e
```

## Phase 1 Endpoints

| Method | Path | Access | Description |
|---|---|---|---|
| `GET` | `/api/v1/health` | Public | API and database health check |
| `POST` | `/api/v1/users/invite` | `ADMIN`, `PROPERTY_MANAGER` (role-limited) | Create `PENDING` user, profile, hashed invitation, audit log |
| `POST` | `/api/v1/users/:id/resend-invitation` | `ADMIN`, `PROPERTY_MANAGER` (role-limited) | Revoke old tokens and send a fresh invitation |
| `PATCH` | `/api/v1/users/:id/status` | `ADMIN` | Disable or re-enable a user (disabling revokes all refresh tokens) |
| `POST` | `/api/v1/auth/activate` | Public (throttled) | Activate invited account using token + password |
| `POST` | `/api/v1/auth/login` | Public (throttled) | Authenticate `ACTIVE` user; returns access token + refresh cookie |
| `POST` | `/api/v1/auth/refresh` | Public (cookie, throttled) | Rotate refresh token; reuse revokes all user sessions |
| `POST` | `/api/v1/auth/logout` | Authenticated | Revoke current refresh token and clear cookie |
| `POST` | `/api/v1/auth/forgot-password` | Public (throttled) | Request single-use reset link (generic response) |
| `POST` | `/api/v1/auth/reset-password` | Public (throttled) | Reset password and revoke all refresh tokens |
| `GET` | `/api/v1/auth/me` | Authenticated | Current user profile and role |

## Security Notes

- Raw invitation, password reset, and refresh tokens are **never** stored in the database (SHA-256 hashes only) and **never** printed to server logs. In development, activation/reset links are delivered to MailHog (`http://localhost:8025`) and console logs mask token values as `token=***`.
- `COOKIE_SECURE` defaults to `true` when `NODE_ENV=production`. Set `COOKIE_SECURE=false` only for local HTTP development or Supertest e2e tests.
- Disabling a user revokes all their refresh tokens and causes `JwtStrategy` to reject their existing access tokens immediately.
