/**
 * Strict integer minor-unit money utilities.
 * Never performs floating-point arithmetic on currency values.
 */

export function parseDecimalToMinorUnits(input: string, minorDigits = 2): number {
  const cleaned = input.trim().replace(/,/g, '').replace(/^\$/, '');
  if (!cleaned) return 0;

  const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) {
    throw new Error(`Invalid monetary amount: "${input}"`);
  }

  const sign = match[1] === '-' ? -1n : 1n;
  const whole = BigInt(match[2]);
  const rawFrac = match[3] ?? '';
  const scale = 10n ** BigInt(minorDigits);

  // Round half up beyond minorDigits using pure BigInt math
  let frac = 0n;
  if (rawFrac.length <= minorDigits) {
    frac = BigInt(rawFrac.padEnd(minorDigits, '0') || '0');
  } else {
    frac = BigInt(rawFrac.slice(0, minorDigits));
    if (Number(rawFrac[minorDigits]) >= 5) {
      frac += 1n;
    }
  }

  const minor = sign * (whole * scale + frac);
  return Number(minor);
}

export function minorUnitsToDecimalString(minorUnits: number, minorDigits = 2): string {
  if (!Number.isInteger(minorUnits)) {
    throw new Error('Minor units must be an integer.');
  }
  const big = BigInt(minorUnits);
  const neg = big < 0n;
  const abs = neg ? -big : big;
  const scale = 10n ** BigInt(minorDigits);
  const whole = abs / scale;
  const frac = (abs % scale).toString().padStart(minorDigits, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

export function formatMoney(
  minorUnits: number | null | undefined,
  currency = 'USD',
  locale = 'en-US',
): string {
  if (minorUnits === null || minorUnits === undefined) return '—';
  const sign = minorUnits < 0 ? -1 : 1;
  const decimalStr = minorUnitsToDecimalString(Math.abs(minorUnits));
  const formatted = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(decimalStr));
  return sign < 0 ? `-${formatted}` : formatted;
}

export function addMinor(...values: number[]): number {
  let total = 0n;
  for (const v of values) {
    if (!Number.isInteger(v)) throw new Error('Expected integer minor units.');
    total += BigInt(v);
  }
  return Number(total);
}

export function formatPercent(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value.toFixed(decimals)}%`;
}

export function formatNumber(value: number | null | undefined, locale = 'en-US'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat(locale).format(value);
}
