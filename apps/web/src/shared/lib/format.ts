import { intlLocale, type Locale } from '@/shared/i18n/config';
import { formatMoney, roundMinor } from '@chantia/shared';
import { getCurrency } from './currency';

/**
 * Money and dates, formatted for the reading language.
 *
 * Arabic resolves to `ar-MA-u-nu-latn` — Latin digits. Eastern Arabic numerals
 * are correct for the Middle East but are not what Maghreb business writing
 * uses, and a French-speaking site manager reading the same table would lose it
 * entirely. See `shared/i18n/config.ts`.
 *
 * These live in `shared` rather than in a feature because a dinar is a dinar
 * whatever the screen: a worksite budget, an expense and an hourly rate all
 * read the same way. Anything that formats *a particular domain* — the colour of
 * a status, the sign of a variance — belongs to that feature's `model/` instead.
 */

/**
 * `value` is an amount as the API stores it, in the currency's smallest unit.
 * Written by shared's `formatMoney`, the phone's format too (PROVISIONAL —
 * tech lead 2026-12-11, until the PO's opinion): « 1 234,567 DT », the
 * millimes always shown — a rounded cost is a choice the reader cannot see.
 * Isolated: it keeps its place in a sentence of either direction.
 */
export function formatAmount(value: number | null | undefined, locale: Locale): string {
  // An em dash for a missing amount — never `0 DT`, which is a real figure.
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  // A product computed on the screen (a preview) may carry a fraction of a millime: rounded once, as the API rounds.
  return formatMoney(roundMinor(value), locale, getCurrency());
}

export function formatDate(value: string | null | undefined, locale: Locale): string {
  if (!value) {
    return '—';
  }
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'medium' }).format(
    new Date(value),
  );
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
