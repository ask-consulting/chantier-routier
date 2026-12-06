
import { dayOf } from '@/shared/lib/site-day';

const SITE_TIME_ZONE = 'Africa/Tunis';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A day asked by a link: a real calendar day, never one to come; else today, on the site's clock. */
export function dayOrToday(asked: unknown, now: Date = new Date()): string {
  const today = dayOf(now, 0);
  if (typeof asked !== 'string' || !DAY.test(asked)) {
    return today;
  }
  const parsed = new Date(`${asked}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== asked) {
    return today;
  }
  return asked > today ? today : asked;
}

/** The day before or after, `YYYY-MM-DD`, counted on the calendar — no clock involved. */
export function nextDay(date: string, by: -1 | 1): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + by);
  return at.toISOString().slice(0, 10);
}

/** « samedi 5 décembre 2026 », the day itself whatever the phone's zone. */
export function formatDay(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-TN' : 'fr-TN', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}

/** An instant on the site's clock: « 07:45 ». */
export function siteTime(instant: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-TN' : 'fr-TN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: SITE_TIME_ZONE }).format(new Date(instant));
}

/** The note a correction quotes, when it is on the page. */
export function correctedBy<T extends { id: string; correctsEntryId: string | null }>(entries: readonly T[], entry: T): T | null {
  return entry.correctsEntryId === null ? null : (entries.find((other) => other.id === entry.correctsEntryId) ?? null);
}
