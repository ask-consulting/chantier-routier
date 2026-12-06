/**
 * `YYYY-MM-DD` on the site's clock, `daysBack` days ago: every worksite day is
 * a day in Tunisia — an expense paid, a note taken — wherever the phone is set.
 */
export function dayOf(now: Date, daysBack: number, timeZone = 'Africa/Tunis'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(now.getTime() - daysBack * 24 * 3600 * 1000));
}
