/** « décembre 2026 » — the month itself, whatever the browser's zone. */
export function monthLabel(month: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-TN' : 'fr-TN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
}
