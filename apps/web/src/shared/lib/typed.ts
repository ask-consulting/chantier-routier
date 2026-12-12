import { siteToday } from '@chantia/shared';

/**
 * A number as typed — a comma or a point, three decimals at most, like every
 * quantity and amount here — or `null` when it is not one of at least `min`.
 */
export function typed(value: string, min: number): number | null {
  const trimmed = value.trim();
  if (!/^\d+([.,]\d{1,3})?$/.test(trimmed)) {
    return null;
  }
  const number = Number(trimmed.replace(',', '.'));
  return number >= min ? number : null;
}

/**
 * Today, `YYYY-MM-DD`, as a date input wants it — on the site's clock, as the
 * API counts the days: in UTC, the first hour in Tunis would still be yesterday.
 */
export const today = (): string => siteToday(new Date());
