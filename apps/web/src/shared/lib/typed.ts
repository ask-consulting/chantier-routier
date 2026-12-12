import { siteToday } from '@chantia/shared';

/**
 * A number as typed — a comma or a point, three decimals at most, like every
 * quantity and amount here — or `null` when it is not one from `min` to `max`.
 * Without a `max` of its own: what still counts exactly once in thousandths.
 */
export function typed(value: string, min: number, max: number = Number.MAX_SAFE_INTEGER / 1000): number | null {
  const trimmed = value.trim();
  if (!/^\d+([.,]\d{1,3})?$/.test(trimmed)) {
    return null;
  }
  const number = Number(trimmed.replace(',', '.'));
  return number >= min && number <= max ? number : null;
}

/**
 * Today, `YYYY-MM-DD`, as a date input wants it — on the site's clock, as the
 * API counts the days: in UTC, the first hour in Tunis would still be yesterday.
 */
export const today = (): string => siteToday(new Date());
