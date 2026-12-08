import { PayMode } from '../enums/plan.enums';
import { dayCost, type PaidDay } from '../pay/rates';

/** The months a worker's attendance may be read for: the years a worksite's date may fall in. */
export const MONTH_MIN_YEAR = 2000;
export const MONTH_MAX_YEAR = 2100;

/** Whether a value is a month of the calendar, `YYYY-MM`, within the years a date may fall in. */
export function isMonth(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    return false;
  }
  const year = Number(value.slice(0, 4));
  return year >= MONTH_MIN_YEAR && year <= MONTH_MAX_YEAR;
}

/** The month of a moment, on the site's clock: what « this month » means to the foreman. */
export function monthOf(now: Date, timeZone = 'Africa/Tunis'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(now).slice(0, 7);
}

/** The first and the last day of a month, `YYYY-MM-DD`. */
export function monthBounds(month: string): { first: string; last: string } {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7));
  const days = new Date(Date.UTC(year, index, 0)).getUTCDate();
  return { first: `${month}-01`, last: `${month}-${String(days).padStart(2, '0')}` };
}

/** The month before, `YYYY-MM`. */
export function previousMonth(month: string): string {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7));
  return index === 1 ? `${year - 1}-12` : `${year}-${String(index - 1).padStart(2, '0')}`;
}

/** The month after, `YYYY-MM`. */
export function nextMonth(month: string): string {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7));
  return index === 12 ? `${year + 1}-01` : `${year}-${String(index + 1).padStart(2, '0')}`;
}

/**
 * What a month of days comes to, at the rates frozen on them (`dayCost`).
 * A day paid by the task counts nothing per day — its lump sum is agreed for
 * the whole task — so the total says how many such days it leaves out.
 */
export function monthPay(days: readonly PaidDay[]): { total: number; daysByTask: number } {
  return {
    total: days.reduce((sum, day) => sum + dayCost(day), 0),
    daysByTask: days.filter((day) => day.present && day.payMode === PayMode.TASK).length,
  };
}
