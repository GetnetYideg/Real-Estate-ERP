/**
 * Timezone-safe calendar date formatting.
 * Guarantees "2026-02-01" (or "2026-02-01T00:00:00.000Z") always displays as
 * Feb 1, 2026 in EVERY local timezone without off-by-one shifts.
 */

const CALENDAR_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})/;

export function extractCalendarDate(input: string | Date | null | undefined): string | null {
  if (!input) return null;
  if (input instanceof Date) {
    return input.toISOString().slice(0, 10);
  }
  const match = CALENDAR_DATE_REGEX.exec(input);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

export function formatCalendarDate(
  input: string | Date | null | undefined,
  locale = 'en-US',
): string {
  const iso = extractCalendarDate(input);
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(utcDate);
}

export function formatDateTime(input: string | Date | null | undefined, locale = 'en-US'): string {
  if (!input) return '—';
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
