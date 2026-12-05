import { Locale, type Messages } from '@chantia/shared';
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
 * A message by its dotted key, `{name}` filled in. A key the language lacks
 * shows as itself — the parity test keeps that from shipping.
 */
export function translate(locale: Locale, key: string, values: Record<string, string | number> = {}): string {
  const found = key.split('.').reduce<string | Messages | undefined>(
    (node, part) => (node && typeof node === 'object' ? node[part] : undefined),
    MESSAGES[locale],
  );
  if (typeof found !== 'string') {
    return key;
  }
  return found.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));
}
