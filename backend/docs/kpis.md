# KPI Definitions (Single Source of Truth)

All KPIs are implemented as pure functions in [kpi-definitions.ts](../backend/src/reports/kpi-definitions.ts) and reused identically by both dashboard and report services.

- **Money:** integer minor units (cents). Never floats.
- **Percentages:** `round_half_up(numerator * 10000 / denominator) / 100` (2 decimal places using `BigInt` math).
- **Division by zero:** returns `null` for rates and averages, `0` for counts and sums — never `NaN`.
- **Time basis:** calendar dates (`YYYY-MM-DD`) in `APP_TIMEZONE` (default `UTC`). All KPI functions take explicit `from`, `to`, `asOf` parameters.

| KPI | Numerator | Denominator | Basis / Exclusions |
|---|---|---|---|
| **Physical occupancy rate** | `OCCUPIED` non-deleted units | Total non-deleted units **excluding `UNDER_MAINTENANCE`** | Snapshot `asOf`; soft-deleted excluded |
| **Economic occupancy rate** | `RENT` payments collected (completed) | Sum of `baseRent` across active non-deleted units | Period `[from, to]` |
| **Vacancy count** | Count of `VACANT` non-deleted units | — | Excludes `UNDER_MAINTENANCE` and soft-deleted |
| **Average vacancy duration** | Sum of days since unit's last lease `endDate` (or unit `createdAt`) | Count of `VACANT` units | Snapshot `asOf` |
| **Rent collection rate** | Completed `RENT` payments in period (cash basis) | Non-`VOID` `RENT` invoices issued in period (issue basis) | Legacy `/reports/collection-rate` preserves due-date grouping |
| **Overdue amount & count** | Sum / count of non-`VOID` invoices with `balance > 0` and `dueDate < asOf` | — | Reuses Phase 4 aging buckets (`current`, `1-30`, `31-60`, `61-90`, `90+`) |
| **Average days to pay** | Sum of `(paidAt - issueDate)` days | Completed `RENT` payments in period | Reversed payments excluded |
| **On-time payment rate** | Payments with `paidAt <= dueDate` | Completed `RENT` payments in period | Reversed payments excluded |
| **Company income** | Ledger `4000` Management Fee Income (+ `4100` Late Fee Income if `COMPANY`) | — | Kept strictly separate from owner rent funds |
| **Owner gross rent** | Completed `RENT` payments collected | — | Liability (`2000`), not company income |
| **Maintenance metrics** | Open counts by priority, avg assign/complete hours, total & avg cost, share by `costBorneBy`, recurring (`3+` in unit+category within 90d) | — | Reuses Phase 5 `MaintenanceReportsService` |
| **Lease expiries** | `ACTIVE`/`EXPIRING` leases ending in 30, 60, and 90 days | — | Snapshot `asOf` |
| **Renewal rate** | Renewed leases (`renewedFromLeaseId != null`) | Leases that ended or expired in `[from, to]` | `null` when 0 ended |
| **Average lease length** | Sum of `(endDate - startDate + 1)` days | Lease count in period | Calendar days inclusive |
| **NOI (per property)** | `rentCollected - ownerBorneExpenses` | — | Cash basis |
| **Net to owner** | `NOI + ownerLateFees - managementFee` | — | Matches finalized statements for identical periods |
| **Owner funds payable** | Account `2000` credit balance | — | Paired with finalized unpaid statement totals |
