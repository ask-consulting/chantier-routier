import type { IJournalEntry } from '@chantia/shared';

/** A day `YYYY-MM-DD` as the reader writes dates — the day itself, whatever the browser's zone. */
export function formatDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-TN' : 'fr-TN', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
}

/** An instant as the site's clock reads it: « 07:45 ». */
export function siteTime(instant: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-TN' : 'fr-TN', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Tunis' }).format(new Date(instant));
}

/** The note a correction quotes, if it is on the page — the API keeps it to the same day. */
export function correctedBy(entries: readonly IJournalEntry[], entry: IJournalEntry): IJournalEntry | null {
  return entry.correctsEntryId === null ? null : (entries.find((other) => other.id === entry.correctsEntryId) ?? null);
}
