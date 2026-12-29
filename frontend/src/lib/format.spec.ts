import { addMinor, formatMoney, formatPercent, parseDecimalToMinorUnits } from './money';
import { describe, expect, it } from 'vitest';
import { formatCalendarDate } from './dates';

describe('money utilities', () => {
  it('avoids floating point traps like 0.1 + 0.2', () => {
    const a = parseDecimalToMinorUnits('0.10');
    const b = parseDecimalToMinorUnits('0.20');
    expect(addMinor(a, b)).toBe(30);
    expect(formatMoney(addMinor(a, b))).toBe('$0.30');
  });

  it('rounds half-up beyond 2 decimals and handles large/negative values', () => {
    expect(parseDecimalToMinorUnits('12.345')).toBe(1235);
    expect(parseDecimalToMinorUnits('12.344')).toBe(1234);
    expect(parseDecimalToMinorUnits('-1500.50')).toBe(-150050);
    expect(parseDecimalToMinorUnits('9999999.99')).toBe(999999999);
    expect(formatMoney(-150050)).toBe('-$1,500.50');
    expect(formatMoney(null)).toBe('—');
    expect(formatPercent(33.333)).toBe('33.33%');
  });
});

describe('date utilities', () => {
  it('never shifts YYYY-MM-DD calendar dates across timezones', () => {
    expect(formatCalendarDate('2026-02-01')).toBe('Feb 1, 2026');
    expect(formatCalendarDate('2026-02-01T00:00:00.000Z')).toBe('Feb 1, 2026');
    expect(formatCalendarDate(null)).toBe('—');
  });
});
