/**
 * The languages the product speaks.
 *
 * Shared rather than declared twice: the web picks its message bundle from it,
 * the API stores it on the account, and a language added here has to be handled
 * on both sides or it will not compile.
 */
export enum Locale {
  FRENCH = 'fr',
  ARABIC = 'ar',
}

export const DEFAULT_LOCALE = Locale.FRENCH;

/** Arabic is written right to left; everything else here is not. */
export function directionOf(locale: Locale): 'ltr' | 'rtl' {
  return locale === Locale.ARABIC ? 'rtl' : 'ltr';
}

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && Object.values(Locale).includes(value as Locale);
}

/**
 * The label for `locale` among `labels` — else the default language's, else
 * any there is, else `fallback`. Labels that live in the database (the
 * equipment catalog) can gain a language before the product speaks it, or
 * lack one it does: neither may leave a blank on screen.
 */
export function translated(
  labels: Readonly<Record<string, string>>,
  locale: string,
  fallback = '',
): string {
  return labels[locale] ?? labels[DEFAULT_LOCALE] ?? Object.values(labels)[0] ?? fallback;
}
