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

/**
 * « il y a 12 min », « il y a 2 h », « hier », « il y a 3 j ».
 *
 * Written by hand, not with `Intl.RelativeTimeFormat`: Hermes, the JavaScript
 * engine React Native runs on Android, does not implement it, and the feed
 * crashed on the first real phone (« undefined cannot be used as a
 * constructor ») while every test and the browser preview passed. The same
 * wording as the web; Arabic has its own table, with Latin digits.
 */
export function relativeTime(minutesAgo: number, locale: 'fr' | 'ar' = 'fr'): string {
  const minutes = Math.max(0, Math.round(minutesAgo));
  if (locale === 'ar') {
    return relativeTimeAr(minutes);
  }
  if (minutes < 1) {
    return "à l'instant";
  }
  if (minutes < 60) {
    return `il y a ${minutes}\u00a0min`;
  }
  if (minutes < 24 * 60) {
    return `il y a ${Math.round(minutes / 60)}\u00a0h`;
  }
  const days = Math.round(minutes / (24 * 60));
  return days === 1 ? 'hier' : `il y a ${days}\u00a0j`;
}

/** The same in Arabic — Latin digits, as on the web (`-u-nu-latn`). */
function relativeTimeAr(minutes: number): string {
  if (minutes < 1) {
    return 'الآن';
  }
  if (minutes < 60) {
    return `منذ ${minutes}\u00a0د`;
  }
  if (minutes < 24 * 60) {
    return `منذ ${Math.round(minutes / 60)}\u00a0س`;
  }
  const days = Math.round(minutes / (24 * 60));
  return days === 1 ? 'أمس' : `منذ ${days}\u00a0ي`;
}

/** A share, 0–100, rounded and capped. */
export function percent(part: number, whole: number): number {
  return whole <= 0 ? 0 : Math.min(100, Math.round((part / whole) * 100));
}

/**
 * Millimes → « 1 230 DT », « 350,500 DT ».
 *
 * By hand too: number formatting through `Intl` depends on how much ICU data
 * the phone's engine ships, and a dinar amount is the last thing that should
 * render differently from one phone to the next.
 */
export function formatAmount(minor: number, digits = 0, locale: 'fr' | 'ar' = 'fr'): string {
  const value = fromMinorUnits(minor, DEFAULT_CURRENCY);
  const [whole, fraction] = Math.abs(value).toFixed(digits).split('.');
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  // Latin digits in both languages, as on the web; the dinar's own sign in Arabic.
  const currency = locale === 'ar' ? 'د.ت' : 'DT';
  return `${value < 0 ? '-' : ''}${grouped}${fraction ? `,${fraction}` : ''}\u00a0${currency}`;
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
