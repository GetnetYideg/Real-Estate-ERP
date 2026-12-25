import { BadRequestException } from '@nestjs/common';

/**
 * Exact integer half-up rounding for ratios: round_half_up(amount * numerator / denominator).
 * Uses BigInt internally to eliminate floating-point drift on money calculations.
 *
 * Only non-negative inputs are accepted.
 */
export function roundHalfUpRatio(amount: number, numerator: number, denominator: number): number {
  if (!Number.isInteger(amount) || !Number.isInteger(numerator) || !Number.isInteger(denominator)) {
    throw new BadRequestException('Money ratio inputs must be integers.');
  }
  if (amount < 0 || numerator < 0 || denominator <= 0) {
    throw new BadRequestException('Money ratio inputs must be non-negative with denominator > 0.');
  }

  const bigAmount = BigInt(amount);
  const bigNum = BigInt(numerator);
  const bigDen = BigInt(denominator);
  const rounded = (bigAmount * bigNum + bigDen / 2n) / bigDen;
  return Number(rounded);
}

/**
 * Calculates a percentage of an integer minor-unit amount using basis points (0..10000).
 * Example: 500 bps = 5.00%.
 */
export function calculatePercentageBps(amount: number, basisPoints: number): number {
  if (!Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > 10_000) {
    throw new BadRequestException('Basis points must be an integer between 0 and 10000.');
  }
  return roundHalfUpRatio(amount, basisPoints, 10_000);
}

/**
 * Prorated rent = round_half_up(monthlyRent * occupiedDays / daysInMonth).
 */
export function calculateProratedAmount(
  monthlyRent: number,
  occupiedDays: number,
  daysInMonth: number,
): number {
  return roundHalfUpRatio(monthlyRent, occupiedDays, daysInMonth);
}
