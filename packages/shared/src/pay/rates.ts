import { PayMode } from '../enums/plan.enums';
import { roundMinor } from '../money/money';
import { HOURS_PER_DAY, SALARY_DAYS } from '../planning/pay';

/** A rate and the day it starts to apply — one line of a rate history. */
export interface DatedRate {
  payMode: PayMode;
  rate: number;
  /** `YYYY-MM-DD`. */
  effectiveFrom: string;
}

/**
 * The rate in force on a day: the latest line whose date has come.
 *
 * A day before the first line — a roll call taken for a day before the
 * worker was attached — takes the first rate known: it is the one they were
 * taken on at. `null` only when there is no history at all.
 */
export function rateOn(history: readonly DatedRate[], day: string): DatedRate | null {
  if (history.length === 0) {
    return null;
  }
  const sorted = [...history].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  let inForce = sorted[0]!;
  for (const line of sorted) {
    if (line.effectiveFrom <= day) {
      inForce = line;
    }
  }
  return inForce;
}

/** A day of the roll call, with the rate frozen on it when it was recorded. */
export interface PaidDay {
  present: boolean;
  hours: number;
  payMode: PayMode | null;
  rate: number | null;
}

/**
 * What a day of work costs, in the currency's smallest unit, at the rate
 * frozen on it — never at today's.
 *
 * - By the hour: the hours times the rate.
 * - By the day: the rate for a full day, in proportion for a shorter one.
 * - By the month: the monthly salary frozen on the day, over 26 days.
 * - By the task: nothing per day. A lump sum is agreed for the whole task;
 *   when it counts is open question 3 of docs/02.
 */
export function dayCost(day: PaidDay): number {
  if (!day.present || day.payMode === null || day.rate === null) {
    return 0;
  }
  switch (day.payMode) {
    case PayMode.HOUR:
      return roundMinor(day.hours * day.rate);
    case PayMode.DAY:
      return roundMinor((day.rate * day.hours) / HOURS_PER_DAY);
    case PayMode.TASK:
      return 0;
    case PayMode.MONTH:
      // The salary in force that day over 26 working days, whatever the hours (docs/21).
      return roundMinor(day.rate / SALARY_DAYS);
  }
}

/** Today or later: a raise never rewrites days already worked. */
export function isValidEffectiveDate(effectiveFrom: string, today: string): boolean {
  return effectiveFrom >= today;
}
