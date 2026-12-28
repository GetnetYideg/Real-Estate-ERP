import { roundHalfUpRatio } from '../common/utils/money.util';

/**
 * Single source of truth for Phase 7 KPI math.
 * Every function is pure (no internal clock reads), uses integer minor units
 * and BigInt half-up rounding to 2 decimal places for percentages, and returns
 * null (never NaN) on division by zero.
 */

export function toPercentage2dp(numerator: number, denominator: number): number | null {
  if (denominator <= 0) {
    return null;
  }
  const safeNum = Math.max(0, numerator);
  return roundHalfUpRatio(safeNum, 10_000, denominator) / 100;
}

/**
 * Physical occupancy rate = OCCUPIED / (totalNonDeleted - UNDER_MAINTENANCE).
 * Units temporarily UNDER_MAINTENANCE are excluded from leasable inventory.
 */
export function computePhysicalOccupancyRate(
  occupiedUnits: number,
  totalNonDeletedUnits: number,
  underMaintenanceUnits: number,
): number | null {
  const leasable = totalNonDeletedUnits - underMaintenanceUnits;
  return toPercentage2dp(occupiedUnits, leasable);
}

/**
 * Economic occupancy rate = rentCollected / potentialBaseRent (expressed as %).
 */
export function computeEconomicOccupancyRate(
  rentCollected: number,
  potentialBaseRent: number,
): number | null {
  return toPercentage2dp(rentCollected, potentialBaseRent);
}

/**
 * Rent collection rate = collected / billed (expressed as %).
 */
export function computeCollectionRate(collected: number, billed: number): number | null {
  return toPercentage2dp(collected, billed);
}

/**
 * Average vacancy duration in days (rounded half-up to nearest integer day).
 */
export function computeAverageVacancyDays(vacancyDurationsDays: readonly number[]): number | null {
  if (vacancyDurationsDays.length === 0) {
    return null;
  }
  const total = vacancyDurationsDays.reduce((s, d) => s + Math.max(0, Math.round(d)), 0);
  return roundHalfUpRatio(total, 1, vacancyDurationsDays.length);
}

/**
 * On-time payment percentage = onTimePayments / totalPayments (expressed as %).
 */
export function computeOnTimePaymentRate(
  onTimeCount: number,
  totalPaymentsCount: number,
): number | null {
  return toPercentage2dp(onTimeCount, totalPaymentsCount);
}

/**
 * Average days to pay (2 decimal places) or null when empty.
 */
export function computeAverageDays(days: readonly number[]): number | null {
  if (days.length === 0) {
    return null;
  }
  const sum = days.reduce((s, d) => s + d, 0);
  return Math.round((sum / days.length) * 100) / 100;
}

/**
 * Lease renewal rate = renewedLeases / endedOrExpiredLeases (expressed as %).
 */
export function computeRenewalRate(
  renewedCount: number,
  endedOrExpiredCount: number,
): number | null {
  return toPercentage2dp(renewedCount, endedOrExpiredCount);
}

/**
 * Net Operating Income (NOI) = rentCollected - ownerBorneExpenses.
 */
export function computeNoi(rentCollected: number, ownerBorneExpenses: number): number {
  return rentCollected - ownerBorneExpenses;
}

/**
 * Net to Owner = NOI + ownerLateFees - managementFee.
 */
export function computeNetToOwner(
  rentCollected: number,
  ownerBorneExpenses: number,
  ownerLateFees: number,
  managementFee: number,
): number {
  return computeNoi(rentCollected, ownerBorneExpenses) + ownerLateFees - managementFee;
}

/**
 * Builds an inclusive list of YYYY-MM month keys between fromStr and toStr (max 36 months).
 */
export function buildMonthRangeKeys(fromMonth: string, toMonth: string): string[] {
  const [fy, fm] = fromMonth.split('-').map(Number);
  const [ty, tm] = toMonth.split('-').map(Number);
  const keys: string[] = [];
  let y = fy;
  let m = fm;
  while (y < ty || (y === ty && m <= tm)) {
    keys.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    if (keys.length > 36) {
      break;
    }
  }
  return keys;
}

/**
 * Classifies aging bucket for an unpaid invoice (matching Phase 4 BillingReportsService).
 */
export type AgingBucketKey = 'current' | 'days1To30' | 'days31To60' | 'days61To90' | 'days90Plus';

export function classifyAgingBucket(daysPastDue: number): AgingBucketKey {
  if (daysPastDue <= 0) return 'current';
  if (daysPastDue <= 30) return 'days1To30';
  if (daysPastDue <= 60) return 'days31To60';
  if (daysPastDue <= 90) return 'days61To90';
  return 'days90Plus';
}
