import { PayMode } from '../enums/plan.enums';
import { HOURS_PER_DAY } from '../planning/pay';
import { dayCost, type PaidDay } from './rates';

/**
 * The pure rules of a month's pay (docs/21). Every amount is a whole number
 * of millimes; every day `YYYY-MM-DD` on the site's clock. The API works the
 * month out with them; no client computes a pay.
 */

/** A day of the roll call as the month's pay reads it: the rate frozen on it, and whether it was validated. */
export interface PayrollDay extends PaidDay {
  /** `YYYY-MM-DD`. */
  date: string;
  worksiteId: string;
  taskId: string | null;
  validated: boolean;
}

/**
 * What a month of roll call gives a worker — on validated days only; the
 * others are counted, not paid. Every count of days is a count of dates.
 */
export interface MonthDays {
  /** Distinct dates present, validated. */
  presentDays: number;
  hours: number;
  /** Hours past the normal day, date by date — counted, not raised (docs/21, question 2). */
  extraHours: number;
  /** By the hour and the day, at the frozen rates. A day by the task counts nothing here. */
  gross: number;
  /** Dates with a day by the task: their lump sum is due when the task is validated. */
  daysByTask: number;
  /** Dates with a day present not validated yet: not paid until it is. */
  unvalidatedDays: number;
  /** Dates with a day validated at no rate: counted 0 (docs/21, question 10). */
  unratedDays: number;
}

/**
 * The hours of one date past the normal day: the one rule of extra hours, for
 * the month's pay and for the calendar of a worker's month alike (docs/21).
 */
export function extraHoursOf(hours: number, normalDayHours: number = HOURS_PER_DAY): number {
  return Math.max(0, hours - normalDayHours);
}

/**
 * The month of one worker, all worksites together. Several lines on one date
 * (two tasks, two worksites) make one day present; their hours add up before
 * the normal day is taken off.
 */
export function monthDays(days: readonly PayrollDay[], normalDayHours: number = HOURS_PER_DAY): MonthDays {
  const present = days.filter((day) => day.present);
  const paid = present.filter((day) => day.validated);
  // Days are dates, everywhere: two lines on one date — two tasks, two worksites — make one day.
  const datesWhere = (lines: readonly PayrollDay[]) => new Set(lines.map((day) => day.date)).size;
  const hoursByDate = new Map<string, number>();
  for (const day of paid) {
    hoursByDate.set(day.date, (hoursByDate.get(day.date) ?? 0) + day.hours);
  }
  let extraHours = 0;
  for (const hours of hoursByDate.values()) {
    extraHours += extraHoursOf(hours, normalDayHours);
  }
  return {
    presentDays: hoursByDate.size,
    hours: paid.reduce((total, day) => total + day.hours, 0),
    extraHours,
    gross: paid.reduce((total, day) => total + dayCost(day), 0),
    daysByTask: datesWhere(paid.filter((day) => day.payMode === PayMode.TASK)),
    unvalidatedDays: datesWhere(present.filter((day) => !day.validated)),
    // A day by the task has no daily rate: its lump sum comes with the task. Any other day without one is short.
    unratedDays: datesWhere(paid.filter((day) => day.payMode !== PayMode.TASK && day.rate === null)),
  };
}

/** A worker's share of a task's lump sum: their days pointed on it. */
export interface LumpSumClaim {
  workerId: string;
  days: number;
}

/**
 * A task's lump sum split by the days each worker pointed on it (docs/21,
 * question 3), by the largest remainder: the shares, whole millimes, add up
 * to the lump sum exactly. Ties go to the order given — the API gives them in
 * a stable order. No day pointed on the task: nobody to pay, nothing split.
 * Amounts and days are whole: `amount × days` stays a safe integer far past
 * any lump sum.
 */
export function lumpSumShares(amount: number, claims: readonly LumpSumClaim[]): { workerId: string; amount: number }[] {
  const counted = claims.filter((claim) => claim.days > 0);
  const total = counted.reduce((sum, claim) => sum + claim.days, 0);
  if (total === 0 || amount <= 0) {
    return [];
  }
  // In whole numbers throughout: a float may give 0.9999…, floored to 0, and the millime would go to the wrong worker.
  const products = counted.map((claim) => amount * claim.days);
  const shares = products.map((product) => (product - (product % total)) / total);
  let left = amount - shares.reduce((sum, share) => sum + share, 0);
  const byRemainder = products.map((product, at) => ({ at, remainder: product % total })).sort((a, b) => b.remainder - a.remainder || a.at - b.at);
  for (const { at } of byRemainder) {
    if (left === 0) {
      break;
    }
    shares[at]! += 1;
    left -= 1;
  }
  return counted.map((claim, at) => ({ workerId: claim.workerId, amount: shares[at]! }));
}

export interface NetInput {
  /** By the hour and the day (`monthDays`). */
  gross: number;
  /** Shares of lump sums of tasks validated in the month. */
  lumpSums: number;
  /** Money advanced from one's pocket, paid back through the pay. */
  reimbursements: number;
  /** Advances given in the month. */
  advances: number;
  /** What the worker still owed from the month before. */
  carriedOwed: number;
  /** The difference with a closed month (`regularization`); may be negative. */
  regularization: number;
}

/**
 * What is paid, and what the worker still owes: an advance larger than the
 * month leaves the rest owed, carried to the next month — never a negative
 * pay (docs/21, question 8).
 */
export function netPay(input: NetInput): { net: number; owedNext: number } {
  const due = input.gross + input.lumpSums + input.reimbursements + input.regularization - input.advances - input.carriedOwed;
  return due >= 0 ? { net: due, owedNext: 0 } : { net: 0, owedNext: -due };
}

/**
 * A closed month never changes (docs/21, question 4): a day of it corrected
 * since adds the difference to the first open month. Positive: owed to the
 * worker; negative: taken back.
 */
export function regularization(frozenGross: number, recomputedGross: number): number {
  return recomputedGross - frozenGross;
}
