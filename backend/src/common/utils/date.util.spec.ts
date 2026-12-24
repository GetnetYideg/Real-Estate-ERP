import { BadRequestException } from '@nestjs/common';
import {
  addDays,
  addMonths,
  dateRangesOverlap,
  diffDays,
  formatCalendarDate,
  formatDisplayDate,
  formatMoneyMinorUnits,
  getTodayCalendarDate,
  parseCalendarDate,
} from './date.util';

describe('date.util', () => {
  it('parses and formats strict YYYY-MM-DD calendar dates', () => {
    const parsed = parseCalendarDate('2027-01-31');
    expect(formatCalendarDate(parsed)).toBe('2027-01-31');
    expect(() => parseCalendarDate('2027-02-30')).toThrow(BadRequestException);
    expect(() => parseCalendarDate('01/31/2027')).toThrow(BadRequestException);
  });

  it('computes today in a specific IANA timezone', () => {
    // 2027-01-01T02:00:00Z is still 2026-12-31 in America/New_York
    const ref = new Date('2027-01-01T02:00:00.000Z');
    expect(formatCalendarDate(getTodayCalendarDate('UTC', ref))).toBe('2027-01-01');
    expect(formatCalendarDate(getTodayCalendarDate('America/New_York', ref))).toBe('2026-12-31');
  });

  it('adds days and months safely across month boundaries', () => {
    const jan31 = parseCalendarDate('2027-01-31');
    expect(formatCalendarDate(addDays(jan31, 1))).toBe('2027-02-01');
    expect(formatCalendarDate(addMonths(jan31, 1))).toBe('2027-02-28');
    expect(diffDays(jan31, parseCalendarDate('2027-02-10'))).toBe(10);
  });

  it('treats inclusive ranges as overlapping and adjacent ranges as non-overlapping', () => {
    const aStart = parseCalendarDate('2027-01-01');
    const aEnd = parseCalendarDate('2027-01-31');

    expect(
      dateRangesOverlap(
        aStart,
        aEnd,
        parseCalendarDate('2027-02-01'),
        parseCalendarDate('2027-06-30'),
      ),
    ).toBe(false);

    expect(
      dateRangesOverlap(
        aStart,
        aEnd,
        parseCalendarDate('2027-01-31'),
        parseCalendarDate('2027-06-30'),
      ),
    ).toBe(true);
  });

  it('formats money minor units and dates consistently', () => {
    expect(formatMoneyMinorUnits(185000, 'USD', 'en-US')).toBe('$1,850.00');
    expect(formatDisplayDate(parseCalendarDate('2027-01-15'), 'en-US')).toBe('Jan 15, 2027');
  });
});
