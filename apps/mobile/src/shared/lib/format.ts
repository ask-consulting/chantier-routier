import { DEFAULT_CURRENCY, fromMinorUnits, toMinorUnits } from '@chantia/shared';
import type { Tone } from '@/shared/theme/tokens';

/**
 * Words, numbers and times as people read them — the same rules as the web's
 * `shared/lib/format.ts`. Pure functions: tested without a phone.
 */

/** « Karim Ben Salah » → « KB ». Two letters at most; nothing for nothing. */
export function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0]!.toLocaleUpperCase())
    .join('');
}

const SEEDED: readonly Tone[] = ['info', 'success', 'signal', 'neutral'];

/** A colour drawn from a name, the same every time — never red, which means « late ». */
export function toneFor(seed: string): Tone {
  let hash = 0;
  for (const char of seed) {
    hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  }
  return SEEDED[hash % SEEDED.length]!;
}

/** « il y a 2 h », « hier » — `Intl` does the wording. */
export function relativeTime(minutesAgo: number, locale = 'fr'): string {
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
  if (minutesAgo < 60) {
    return format.format(-Math.max(0, Math.round(minutesAgo)), 'minute');
  }
  if (minutesAgo < 24 * 60) {
    return format.format(-Math.round(minutesAgo / 60), 'hour');
  }
  return format.format(-Math.round(minutesAgo / (24 * 60)), 'day');
}

/** A share, 0–100, rounded and capped. */
export function percent(part: number, whole: number): number {
  return whole <= 0 ? 0 : Math.min(100, Math.round((part / whole) * 100));
}

/** Millimes → « 1 230 DT ». Thousands grouped the French way, the dinar written as people write it. */
export function formatAmount(minor: number, digits = 0): string {
  const value = fromMinorUnits(minor, DEFAULT_CURRENCY);
  const number = new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
  return `${number} DT`;
}

/** « 350 », « 350,5 », « 1 250.750 » → millimes; `null` for anything not a positive amount. */
export function parseAmount(input: string): number | null {
  const normalised = input.replace(/[\s  ]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,3})?$/.test(normalised)) {
    return null;
  }
  const value = toMinorUnits(Number(normalised), DEFAULT_CURRENCY);
  return value > 0 ? value : null;
}
