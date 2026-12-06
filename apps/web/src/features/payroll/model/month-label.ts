/** « décembre 2026 » — the month itself, whatever the browser's zone. */
export function monthLabel(month: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-TN' : 'fr-TN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
}

/** Hours as the reader writes numbers: « 7,5 », « ٧٫٥ » — two decimals at most. */
export function formatHours(hours: number, locale: string): string {
  return new Intl.NumberFormat(locale === 'ar' ? 'ar-TN' : 'fr-TN', { maximumFractionDigits: 2 }).format(hours);
}
