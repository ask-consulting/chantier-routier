import { intlLocale, type Locale } from '@/shared/i18n/config';
import { formatMoney, roundMinor } from '@chantia/shared';
import { getCurrency } from './currency';

/**
 * Money and dates, formatted for the reading language.
 *
 * Arabic resolves to `ar-TN` — Latin digits. Eastern Arabic numerals
 * are correct for the Middle East but are not what Maghreb business writing
 * uses, and a French-speaking site manager reading the same table would lose it
 * entirely. See `shared/i18n/config.ts`.
 *
 * These live in `shared` rather than in a feature because a dinar is a dinar
 * whatever the screen: a worksite budget, an expense and an hourly rate all
 * read the same way. Anything that formats *a particular domain* — the colour of
 * a status, the sign of a variance — belongs to that feature's `model/` instead.
 */

/** Instead of an amount past what a number holds exactly: said, never a dash, which reads « none ». */
const TOO_BIG: Record<Locale, string> = { fr: 'montant trop grand', ar: 'مبلغ كبير برشا' };

/**
 * `value` is an amount as the API stores it, in the currency's smallest unit.
 * Written by shared's `formatMoney`, the phone's format too (decided by the
 * PO, 2026-12-11): « 1 234,567 DT », the
 * millimes always shown — a rounded cost is a choice the reader cannot see.
 * Isolated: it keeps its place in a sentence of either direction.
 */
export function formatAmount(value: number | null | undefined, locale: Locale): string {
  // An em dash for a missing amount — never `0 DT`, which is a real figure.
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  // A product computed on the screen (a preview) may carry a fraction of a millime: rounded once, as the API rounds.
  const minor = roundMinor(value);
  // The API takes amounts up to that very bound: past it, only a product of what is typed
  // here — and it must not bring the whole page down, as `formatMoney` would.
  return Number.isSafeInteger(minor) ? formatMoney(minor, locale, getCurrency()) : TOO_BIG[locale];
}

/**
 * A day as it is written (`YYYY-MM-DD`), whatever the reader's zone: read as an
 * instant, « 5 December » became the 4th on a browser set to America. An
 * instant is said by its day on the site's clock, as the API counts them.
 */
export function formatDate(value: string | null | undefined, locale: Locale): string {
  if (!value) {
    return '—';
  }
  const timeZone = /^\d{4}-\d{2}-\d{2}$/.test(value) ? 'UTC' : 'Africa/Tunis';
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'medium', timeZone }).format(new Date(value));
}

/** An instant with its time, on the site's clock too: « 5 déc. 2026, 00:30 ». */
export function formatMoment(value: string, locale: Locale): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23', timeZone: 'Africa/Tunis' }).format(new Date(value));
}

/**
 * « il y a 2 h », « hier », « il y a 3 j » — in the reader's language.
 *
 * `Intl.RelativeTimeFormat` does the wording, including the Arabic plural forms
 * a hand-written table would get wrong. The unit is picked here: minutes under
 * an hour, hours under a day, days beyond.
 */
export function relativeTime(minutesAgo: number, locale: string): string {
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
  if (minutesAgo < 60) {
    return format.format(-Math.max(0, Math.round(minutesAgo)), 'minute');
  }
  if (minutesAgo < 24 * 60) {
    return format.format(-Math.round(minutesAgo / 60), 'hour');
  }
  return format.format(-Math.round(minutesAgo / (24 * 60)), 'day');
}

/** A file's size as a person reads it: kilobytes under a megabyte, then megabytes. */
export function formatFileSize(bytes: number, locale: Locale): string {
  const mega = bytes >= 1024 * 1024;
  return new Intl.NumberFormat(intlLocale(locale), { style: 'unit', unit: mega ? 'megabyte' : 'kilobyte', maximumFractionDigits: 1 }).format(bytes / (mega ? 1024 * 1024 : 1024));
}
