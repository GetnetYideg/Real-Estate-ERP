import { BadRequestException } from '@nestjs/common';

const ISO_DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/**
 * Parses a strict YYYY-MM-DD calendar date string (or Date) into a UTC midnight Date.
 * Rejects impossible calendar dates such as 2027-02-30.
 */
export function parseCalendarDate(input: string | Date): Date {
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) {
      throw new BadRequestException('Invalid calendar date.');
    }
    return new Date(Date.UTC(input.getUTCFullYear(), input.getUTCMonth(), input.getUTCDate()));
  }

  if (typeof input !== 'string') {
    throw new BadRequestException('Date must be in YYYY-MM-DD format.');
  }

  const trimmed = input.trim();
  const match = ISO_DATE_ONLY_REGEX.exec(trimmed);
  if (!match) {
    throw new BadRequestException(`Invalid date "${input}". Expected YYYY-MM-DD format.`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new BadRequestException(`Invalid calendar date "${input}".`);
  }

  return date;
}

export function formatCalendarDate(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Returns today's calendar date (UTC midnight) evaluated in the configured IANA timezone.
 */
export function getTodayCalendarDate(timeZone = 'UTC', referenceNow: Date = new Date()): Date {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const formatted = formatter.format(referenceNow);
  return parseCalendarDate(formatted);
}

export function addDays(date: Date, days: number): Date {
  const normalized = parseCalendarDate(date);
  return new Date(normalized.getTime() + days * MS_PER_DAY);
}

export function addMonths(date: Date, months: number): Date {
  const normalized = parseCalendarDate(date);
  const year = normalized.getUTCFullYear();
  const monthIndex = normalized.getUTCMonth() + months;
  const day = normalized.getUTCDate();

  const targetYear = year + Math.floor(monthIndex / 12);
  const targetMonth = ((monthIndex % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();

  return new Date(Date.UTC(targetYear, targetMonth, Math.min(day, daysInTargetMonth)));
}

export function diffDays(from: Date, to: Date): number {
  const a = parseCalendarDate(from).getTime();
  const b = parseCalendarDate(to).getTime();
  return Math.round((b - a) / MS_PER_DAY);
}

/**
 * Inclusive calendar date range overlap check matching PostgreSQL daterange(start, end, '[]').
 * Adjacent ranges (e.g., 2027-01-31 and 2027-02-01) do NOT overlap.
 */
export function dateRangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  const s1 = parseCalendarDate(aStart).getTime();
  const e1 = parseCalendarDate(aEnd).getTime();
  const s2 = parseCalendarDate(bStart).getTime();
  const e2 = parseCalendarDate(bEnd).getTime();
  return s1 <= e2 && e1 >= s2;
}

export function formatMoneyMinorUnits(
  amountMinorUnits: number,
  currency = 'USD',
  locale = 'en-US',
): string {
  const formatter = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return formatter.format(amountMinorUnits / 100);
}

export function formatDisplayDate(date: Date, locale = 'en-US'): string {
  const normalized = parseCalendarDate(date);
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(normalized);
}
