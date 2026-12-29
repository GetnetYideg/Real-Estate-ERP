# Real Estate Management ERP

Full-stack Real Estate Management ERP covering **Phases 1–8**:

- **Backend (`./backend`)**: NestJS + TypeScript (strict), PostgreSQL 16, Prisma ORM, Argon2, JWT + rotating `httpOnly` refresh cookies, double-entry accounting ledger, automated daily jobs (lease lifecycle, billing/late fees, maintenance SLAs, notification retention), PDFKit & safe CSV exports, OpenAPI/Swagger (`/api/docs`), and in-app notifications.
- **Frontend (`./frontend`)**: React 18 + Vite + TypeScript (strict), Tailwind CSS + Radix UI primitives, TanStack Query v5, React Hook Form + Zod, Recharts, typed OpenAPI client (`openapi-typescript`), Vitest + Testing Library + MSW, Playwright e2e suite, and Nginx multi-stage Docker image with strict CSP headers.

## Architecture

```mermaid
flowchart LR
  Browser["Browser (React 18 SPA)"] -->|"Same-origin /api/v1/* + httpOnly refresh cookie"| Nginx["Nginx / Vite Dev Proxy"]
  Nginx --> API["NestJS API (:3000)"]
  API --> PG[("PostgreSQL 16")]
  API --> SMTP["MailHog / SMTP"]
  API --> Storage["Local Disk Uploads (StorageService)"]
```

- **Same-origin cookie proxy**: Both Vite (`server.proxy`) and Nginx (`/api/` → `http://backend:3000/api/`) proxy API traffic so `SameSite=Strict` refresh cookies work without cross-origin friction.
- **In-memory access token**: Access tokens live strictly in memory (`frontend/src/api/client.ts`), never in `localStorage` or `sessionStorage`, with single-flight refresh on concurrent `401` responses.
- **Money & Dates**: All currency values are stored and manipulated as **integer minor units** (never floats). Calendar dates (`YYYY-MM-DD`) are formatted with UTC pinning (`frontend/src/lib/dates.ts`) to prevent timezone off-by-one shifts.

## Role & Portal Matrix

| Role | Portal Home | Capabilities |
|---|---|---|
| `ADMIN` | `/staff/dashboard` | Full access: portfolio, leases, billing, maintenance, vendors, finance/ledger, reports, users, audit logs, system settings |
| `ACCOUNTANT` | `/staff/dashboard` | Billing (generate, record/reverse payments, void, waive), maintenance expenses, full double-entry finance/ledger, owner statements & payouts, all reports |
| `PROPERTY_MANAGER` | `/staff/dashboard` | Properties, units, owners, tenants, leases, billing view & payments/waivers, maintenance & vendors, operational reports (no finance ledger or admin settings) |
| `OWNER` | `/owner/dashboard` | Own properties (read-only), occupancy, work orders (read-only + approve over-threshold quotes), finalized/paid statements + PDF, payout history |
| `TENANT` | `/tenant/home` | Lease summary & PDF, invoices/payments & PDF receipts, "How to Pay" instructions, maintenance intake (with emergency confirmation) & public timeline |
| `VENDOR` | `/vendor/jobs` | Assigned jobs only, start work, submit completion cost & notes (never sees owner details or internal notes) |

> **Security note:** UI route guards and menu filtering are convenience only. Every backend endpoint enforces JWT auth, `@Roles()`, and service-level ownership scoping.

## Quick Start (Docker Compose)

```bash
docker compose up -d --build
```

Run database migrations and seed demo data inside the backend container (or locally against Postgres):

```bash
cd backend
npx prisma migrate deploy
npx prisma db seed
```

- **Frontend (Nginx)**: `http://localhost:8080`
- **Backend API**: `http://localhost:3000/api/v1`
- **Swagger Docs**: `http://localhost:3000/api/docs`
- **Health Check**: `http://localhost:3000/api/v1/health`
- **MailHog UI**: `http://localhost:8025`

## Local Development

### Backend

```bash
cd backend
cp .env.example .env
npm install
npx prisma migrate dev
npx prisma db seed
npm run start:dev
```

### Frontend

```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```

Vite serves on `http://localhost:5173` and proxies `/api` to `http://localhost:3000`.

## Demo Accounts (Development Seed Only)

| Role | Email | Password |
|---|---|---|
| `ADMIN` | `admin@realestate-erp.local` | `ChangeMe123!Admin` (`SEED_ADMIN_PASSWORD`) |
| `PROPERTY_MANAGER` | `manager@realestate-erp.local` | `DemoPass123!Erp` (`SEED_DEMO_PASSWORD`) |
| `ACCOUNTANT` | `accountant@realestate-erp.local` | `DemoPass123!Erp` |
| `OWNER` | `owner1@realestate-erp.local`, `owner2@realestate-erp.local` | `DemoPass123!Erp` |
| `TENANT` | `tenant1@realestate-erp.local` … `tenant5@realestate-erp.local` | `DemoPass123!Erp` |
| `VENDOR` | `vendor1@realestate-erp.local`, `vendor2@realestate-erp.local` | `DemoPass123!Erp` |

## Regenerating the Typed OpenAPI Client

Whenever backend DTOs or controllers change:

```bash
cd backend
npx ts-node scripts/export-openapi.ts

cd ../frontend
npm run api:generate
```

This updates `backend/openapi.json` and regenerates `frontend/src/api/schema.d.ts`.

## Verification Commands

```bash
# Backend
cd backend && npm run lint && npm run build && npm test

# Frontend
cd frontend && npm run lint && npm run typecheck && npm run build && npm test

# End-to-end (requires running backend + seeded Postgres)
cd frontend && npm run test:e2e
```

## Security & Headers (`frontend/nginx.conf`)

- `Content-Security-Policy`: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';`
- `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`

## Environment Limitations

In offline/sandboxed environments where PostgreSQL 16 is stopped:
- Backend unit tests, lint, build, and offline OpenAPI export pass.
- Frontend lint, typecheck, build, and Vitest/RTL/MSW tests pass.
- Live database migrations, seed verification, MailHog delivery, Playwright runs against a running backend, screenshots, and Lighthouse audits should be executed after starting Docker Compose / PostgreSQL.

## Backend Documentation

- Detailed backend phase docs & KPI definitions: [`backend/README.md`](./backend/README.md), [`backend/docs/kpis.md`](./backend/docs/kpis.md).
