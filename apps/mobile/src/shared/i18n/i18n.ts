import { isPlural, Locale, type Messages } from '@chantia/shared';
import { ar } from './messages/ar';
import { fr } from './messages/fr';

export const MESSAGES: Record<Locale, Messages> = { [Locale.FRENCH]: fr, [Locale.ARABIC]: ar };

/**
 * The language to speak: the account's own choice first, then the phone's,
 * then French. Only the languages the app has.
 */
export function resolveLocale(accountLocale: string | null | undefined, deviceLanguage: string | null | undefined): Locale {
  for (const candidate of [accountLocale, deviceLanguage]) {
    if (candidate === Locale.ARABIC || candidate === Locale.FRENCH) {
      return candidate;
    }
  }
  return Locale.FRENCH;
}

/** Whether the language is written right to left. */
export const isRightToLeft = (locale: Locale): boolean => locale === Locale.ARABIC;

/**
 * The plural form of `count` in the language, by CLDR's rules — written out:
 * Hermes, the engine React Native runs, has no `Intl.PluralRules`.
 * French: 0 and 1 are `one`. Arabic: zero, one, two, few (3-10), many
 * (11-99), other — on the last two digits.
 */
export function pluralForm(locale: Locale, count: number): string {
  const n = Math.abs(count);
  if (locale === Locale.ARABIC) {
    const lastTwo = n % 100;
    if (n === 0) return 'zero';
    if (n === 1) return 'one';
    if (n === 2) return 'two';
    if (Number.isInteger(n) && lastTwo >= 3 && lastTwo <= 10) return 'few';
    if (Number.isInteger(n) && lastTwo >= 11 && lastTwo <= 99) return 'many';
    return 'other';
  }
  return Math.trunc(n) <= 1 ? 'one' : 'other';
}

/**
 * A message by its dotted key, `{name}` filled in. A plural takes its form from
 * `count`, by the language's own rules (Arabic: zero, one, two, few, many,
 * other). A key the language lacks shows as itself — the parity test keeps
 * that from shipping.
 */
export function translate(locale: Locale, key: string, values: Record<string, string | number> = {}): string {
  const found = key.split('.').reduce<string | Messages | undefined>(
    (node, part) => (node && typeof node === 'object' ? node[part] : undefined),
    MESSAGES[locale],
  );
  const count = values.count;
  // A plural: the form the language's rules give for `count`, `other` failing that.
  const text =
    found !== undefined && typeof found !== 'string' && isPlural(found) && typeof count === 'number'
      ? (found[pluralForm(locale, count)] ?? found.other)
      : found;
  if (typeof text !== 'string') {
    return key;
  }
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));
}
