# Real Estate Management ERP — Backend (Phases 1–6)

NestJS + TypeScript (strict mode) + PostgreSQL 16 + Prisma ORM REST API implementing:

- **Phase 1 (Foundation):** invitation-based registration, JWT auth (15-min access token + rotating 7-day `httpOnly` refresh cookie with reuse detection), single-use password reset, global RBAC, audit logging, Swagger at `/api/docs`, health check at `/api/v1/health`.
- **Phase 2 (Core Data):** Owners, Tenants, Properties, Units (with bulk creation and lease-reserved occupancy rules), Documents (magic-byte verified uploads, swappable `StorageService`).
- **Phase 3 (Lease Management):** Lease CRUD & state machine, PostgreSQL `btree_gist` overlap exclusion constraint, activation/renewal/termination, deposits, daily lifecycle job, lease PDFs.
- **Phase 4 (Rent & Billing):** Billing settings, PostgreSQL sequences, idempotent invoice generation with proration & credits, overdue/late-fee job, row-locked payments (`PAYMENT_RECORDER`), reversals & voids, PDFs, arrears & collection-rate reports.
- **Phase 5 (Maintenance & Vendors):** Vendors (portal + phone-only), work order intake & role projections, quotes, owner approval threshold (`EMERGENCY` bypass), unit-downtime coordination, immutable `Expense` ledger & tenant charge-backs, SLA monitor job, cost/summary reports.
- **Phase 6 (Accounting & Owner Payouts):** Double-entry chart of accounts, append-only PostgreSQL-guarded ledger (`LedgerService`), idempotent event subscribers, reconciliation job (`check` / `fix`), fiscal period close/reopen, cash-basis owner statements with zero-drift line sums & partial-unique source links, row-locked payouts & reversals, statement PDFs, owner portal views, and 7 financial reports with `?format=csv`.

## Quick Start

```bash
docker compose up -d
cd backend && cp .env.example .env
npm install
npx prisma migrate dev
npx prisma db seed
npm run start:dev
```

- API base URL: `http://localhost:3000/api/v1`
- Health check: `http://localhost:3000/api/v1/health`
- Swagger docs: `http://localhost:3000/api/docs`
- MailHog Web UI: `http://localhost:8025`

## Seeded Demo Accounts (Non-Production Only)

| Role | Email | Password |
|---|---|---|
| `ADMIN` | `admin@realestate-erp.local` | `ChangeMe123!Admin` |
| `PROPERTY_MANAGER` | `manager@realestate-erp.local` | `DemoPass123!Erp` |
| `ACCOUNTANT` | `accountant@realestate-erp.local` | `DemoPass123!Erp` |
| `OWNER` (x2) | `owner1@realestate-erp.local`, `owner2@realestate-erp.local` | `DemoPass123!Erp` |
| `TENANT` (x5) | `tenant1@realestate-erp.local` … `tenant5@realestate-erp.local` | `DemoPass123!Erp` |
| `VENDOR` (portal x2 + offline x4) | `vendor1@realestate-erp.local`, `vendor2@realestate-erp.local` | `DemoPass123!Erp` |

## Accounting Model & Posting Table

This company manages properties **on behalf of owners**. Rent collected is **not** company revenue — it is a liability (`2000 Owner Funds Payable`). Only management fees (and late fees when `lateFeeOwnership = COMPANY`) are company income.

| Event / Source | Debit | Credit |
|---|---|---|
| Rent invoice issued | `1100` Accounts Receivable | `2000` Owner Funds Payable |
| Deposit invoice issued | `1100` Accounts Receivable | `2100` Security Deposits Held |
| Tenant maintenance invoice (`OTHER`) | `1100` Accounts Receivable | `4200` Maintenance Recovery |
| Invoice voided | Equal & opposite reversal of invoice entry | — |
| Payment recorded (+ optional overpayment) | `1000` Cash / Bank | `1100` AR (applied), `2200` Tenant Credits (excess) |
| Tenant credit applied | `2200` Tenant Credits | `1100` Accounts Receivable |
| Payment reversed | Equal & opposite reversal of payment entry | — |
| Late fee applied | `1100` AR | `4100` Late Fee Income (`COMPANY`) or `2000` Owner Funds Payable (`OWNER`) |
| Late fee waived | Equal & opposite reversal of late fee entry | — |
| Expense (`OWNER`-borne) | `2000` Owner Funds Payable | `1000` Cash / Bank |
| Expense (`COMPANY` / `TENANT`-borne) | `5000` Maintenance Expense | `1000` Cash / Bank |
| Expense reversed | Equal & opposite reversal of expense entry | — |
| Deposit settlement | `2100` Security Deposits Held | `1000` Cash / Bank (refund), `2000` Owner Funds Payable (deductions) |
| Statement finalized (management fee) | `2000` Owner Funds Payable | `4000` Management Fee Income |
| Owner payout recorded | `2000` Owner Funds Payable | `1000` Cash / Bank |
| Manual / reversal entries | User-defined / equal & opposite | — |

### Append-Only & Balance Guarantees

- `journal_lines`: PostgreSQL trigger blocks **all** `UPDATE` and `DELETE`; `CHECK` enforces strictly one non-zero side per line; deferred constraint trigger (`DEFERRABLE INITIALLY DEFERRED`) enforces `COUNT(*) >= 2` and `SUM(debit) = SUM(credit)` at commit time.
- `journal_entries`: PostgreSQL trigger blocks `DELETE` and permits `UPDATE` **only** to transition `POSTED -> REVERSED` and set `reversed_by_entry_id`.
- `UNIQUE (source_type, source_id)` makes every event subscriber and reconciliation run strictly idempotent.

### Owner Statement Formula & Lifecycle

```mermaid
stateDiagram-v2
    [*] --> DRAFT: POST /owner-statements/generate
    DRAFT --> FINALIZED: POST /owner-statements/:id/finalize
    DRAFT --> VOID: void / regenerate
    FINALIZED --> PAID: payouts sum to netPayout
    FINALIZED --> VOID: void (no completed payouts)
    PAID --> FINALIZED: POST /payouts/:id/reverse
    VOID --> [*]
```

- **Cash basis:** rent lines come from `COMPLETED` `RENT` payments with `paidAt` in `[periodStart, periodEnd]`; prior-statement reversals in the period appear as negative lines.
- **Management fee:** `PERCENTAGE` = `round_half_up(propertyGrossRent * feeBps / 10000)` once per property; `FIXED` = `feeValue * occupiedUnitCount` (units with an `ACTIVE`/`EXPIRING` lease overlapping the period).
- **Worked example:** Gross rent `$2,000.00` (`200000`), `10.00%` fee (`1000` bps → `20000`), owner-borne repair `$300.00` (`30000`), carry-forward `$0` → `rawNet = 200000 - 20000 - 30000 = 150000` (`$1,500.00`). If expenses were `$2,100.00`, `rawNet = -30000`, so `netPayout = 0` and `carriedForwardOut = -30000` (deducted automatically next period).
- Every total is computed strictly by summing its `OwnerStatementLine` rows. `statement_source_links` uses a partial unique index (`WHERE is_active = true`) so no payment or expense is ever included in two active statements.

### Fiscal Periods & Scheduled Jobs (`APP_TIMEZONE`, default `UTC`)

- Posting into a `CLOSED` fiscal period is rejected everywhere (`409`). Closing is blocked if any `DRAFT` owner statement or unposted source event exists for that month. Reopening requires `ADMIN` + mandatory reason (audited).

| Schedule | Service Method | Purpose | Manual Trigger |
|---|---|---|---|
| `01:00` daily | `LeaseLifecycleService.runDaily` | Lease expiry & reminders | `POST /api/v1/leases/jobs/run` (`ADMIN`) |
| `02:00` daily | `InvoiceGenerationService.runDaily` | Due rent invoices & credits | `POST /api/v1/invoices/generate` (`ADMIN`, `ACCOUNTANT`) |
| `03:00` daily | `LateFeeService.runDaily` | Overdue & late fees | `POST /api/v1/invoices/late-fees/run` (`ADMIN`, `ACCOUNTANT`) |
| `04:00` daily | `MaintenanceMonitorService.runDaily` | SLA escalations & quote expiry | `POST /api/v1/maintenance/jobs/run` (`ADMIN`) |
| `04:30` daily | `LedgerReconciliationService.run` | Verify & backfill missed postings | `POST /api/v1/ledger/reconcile` (`ADMIN`, `ACCOUNTANT`; `fix` disabled in prod) |
| `05:00` daily | `OwnerStatementsService.handleAutoGenerateCron` | Auto-generate prior month `DRAFT` statements (when enabled) | `POST /api/v1/owner-statements/generate` |

## Phase 6 Endpoints & Role Matrix (prefix `/api/v1`)

| Method | Path | Roles | Description |
|---|---|---|---|
| `GET` / `PATCH` | `/accounting/settings` | `ADMIN` | Late-fee ownership (`COMPANY`/`OWNER`), auto-draft day |
| `GET` | `/accounts` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER` | Chart of accounts |
| `POST` / `PATCH :id` | `/accounts` | `ADMIN`, `ACCOUNTANT` | Create/update accounts (system accounts protected) |
| `POST` / `POST :id/reverse` | `/journal-entries` | `ADMIN`, `ACCOUNTANT` | Post balanced `MANUAL` entry or reverse once |
| `GET` / `GET :id` | `/journal-entries` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER` | List/inspect journal entries & lines |
| `GET` | `/ledger/accounts/:id` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER` | Running-balance account ledger |
| `POST` | `/ledger/reconcile` | `ADMIN`, `ACCOUNTANT` | Run `check` (always) or `fix` (env-gated) |
| `GET` | `/fiscal-periods` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER` | List fiscal periods |
| `POST` | `/fiscal-periods/:id/close` / `reopen` | `ADMIN` | Close (clean checks) or reopen (reason required) |
| `POST` | `/owner-statements/generate` | `ADMIN`, `ACCOUNTANT` | Generate/regenerate `DRAFT` statements |
| `GET` / `GET :id` / `GET :id/pdf` | `/owner-statements` | Staff; `OWNER` (`FINALIZED`/`PAID` own only) | List, detail with reconciliation block, PDF |
| `POST` | `/owner-statements/:id/adjustments` | `ADMIN`, `ACCOUNTANT` | Add `ADJUSTMENT` line (`DRAFT` only) |
| `POST` | `/owner-statements/:id/finalize` / `void` | `ADMIN`, `ACCOUNTANT` | Finalize & post fee, or void & release sources |
| `POST` | `/owner-statements/:id/payouts` | `ADMIN`, `ACCOUNTANT` | Record payout (row-locked, partial/full) |
| `POST` | `/payouts/:id/reverse` | `ADMIN`, `ACCOUNTANT` | Reverse payout & revert `PAID -> FINALIZED` |
| `GET` | `/owners/me/statements` / `:id` / `:id/pdf` / `payouts` | `OWNER` | Owner portal read-only statements & payouts |
| `GET` | `/reports/trial-balance`, `income-statement`, `balance-sheet`, `receivables`, `owner-funds`, `cash-flow` | `ADMIN`, `ACCOUNTANT`, `PROPERTY_MANAGER` | Financial reports (`?format=csv` supported) |
| `GET` | `/reports/property-profitability` | Staff; `OWNER` (own properties) | Per-property profitability (`?format=csv` supported) |

## Environment Variables

Same as Phases 1–5 (`DATABASE_URL`, `TEST_DATABASE_URL`, `JWT_SECRET`, `APP_TIMEZONE`, `APP_LOCALE`, `COMPANY_NAME`, `ENABLE_MANUAL_JOBS`, SMTP, storage). Accounting policy (`lateFeeOwnership`, `autoGenerateDay`, `autoGenerateEnabled`) lives in `accounting_settings`.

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

## Known Limitations

- Simplified cash-basis owner accounting (paid-on-completion expenses; no Accounts Payable subledger, bank feeds, tax filing, or multi-currency conversion).
- Domain events are dispatched post-commit via `EventEmitter2` with idempotent subscribers + daily reconciliation safety net.
