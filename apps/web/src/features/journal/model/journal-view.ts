import { JOURNAL_RANGE_MAX_DAYS, type IJournalEntry } from '@chantia/shared';

/** A day `YYYY-MM-DD` as the reader writes dates — the day itself, whatever the browser's zone. */
export function formatDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-TN' : 'fr-TN', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
}

/** An instant as the site's clock reads it, on 24 hours: « 16:05 » — fr-TN and ar-TN would say « 04:05 PM », « 04:05 م ». */
export function siteTime(instant: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-TN' : 'fr-TN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Africa/Tunis' }).format(new Date(instant));
}

/** The note a correction quotes, if it is on the page — the API keeps it to the same day. */
export function correctedBy(entries: readonly IJournalEntry[], entry: IJournalEntry): IJournalEntry | null {
  return entry.correctsEntryId === null ? null : (entries.find((other) => other.id === entry.correctsEntryId) ?? null);
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** Today on the site's clock, `YYYY-MM-DD`. */
export function siteToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(now);
}

/** A day `daysBack` days before `day` (negative: after), on the calendar — no clock involved. */
export function dayBefore(day: string, daysBack: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - daysBack * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The day an address asks for (`?date=`), if it is one a page can show: a real
 * day of the calendar, never one still to come on the site. Anything else: none.
 */
export function askedDay(value: string | null, today: string): string | null {
  if (value === null || !DAY.test(value)) {
    return null;
  }
  // Read on the calendar: « 2026-02-30 » is no day, whether the engine refuses it or rolls it over.
  const time = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    return null;
  }
  return value > today ? null : value;
}

/** The span of days shown, `JOURNAL_RANGE_MAX_DAYS` at most, ending on `to`. */
export function spanEnding(to: string): { from: string; to: string } {
  return { from: dayBefore(to, JOURNAL_RANGE_MAX_DAYS - 1), to };
}
