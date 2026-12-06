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

/** What a month of roll call gives a worker — on validated days only; the others are counted, not paid. */
export interface MonthDays {
  /** Distinct dates present, validated. */
  presentDays: number;
  hours: number;
  /** Hours past the normal day, date by date — counted, not raised (docs/21, question 2). */
  extraHours: number;
  /** By the hour and the day, at the frozen rates. A day by the task counts nothing here. */
  gross: number;
  /** Days present by the task: their lump sum is due when the task is validated. */
  daysByTask: number;
  /** Days present not validated yet: not paid until they are. */
  unvalidatedDays: number;
  /** Days present, validated, at no rate: counted 0 (docs/21, question 10). */
  unratedDays: number;
}

/**
 * The month of one worker, all worksites together. Several lines on one date
 * (two tasks, two worksites) make one day present; their hours add up before
 * the normal day is taken off.
 */
export function monthDays(days: readonly PayrollDay[], normalDayHours: number = HOURS_PER_DAY): MonthDays {
  const present = days.filter((day) => day.present);
  const paid = present.filter((day) => day.validated);
  const hoursByDate = new Map<string, number>();
  for (const day of paid) {
    hoursByDate.set(day.date, (hoursByDate.get(day.date) ?? 0) + day.hours);
  }
  let extraHours = 0;
  for (const hours of hoursByDate.values()) {
    extraHours += Math.max(0, hours - normalDayHours);
  }
  return {
    presentDays: hoursByDate.size,
    hours: paid.reduce((total, day) => total + day.hours, 0),
    extraHours,
    gross: paid.reduce((total, day) => total + dayCost(day), 0),
    daysByTask: paid.filter((day) => day.payMode === PayMode.TASK).length,
    unvalidatedDays: present.length - paid.length,
    // A day by the task has no daily rate: its lump sum comes with the task. Any other day without one is short.
    unratedDays: paid.filter((day) => day.payMode !== PayMode.TASK && day.rate === null).length,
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
 */
export function lumpSumShares(amount: number, claims: readonly LumpSumClaim[]): { workerId: string; amount: number }[] {
  const counted = claims.filter((claim) => claim.days > 0);
  const total = counted.reduce((sum, claim) => sum + claim.days, 0);
  if (total === 0 || amount <= 0) {
    return [];
  }
  const exact = counted.map((claim) => (amount * claim.days) / total);
  const shares = exact.map(Math.floor);
  let left = amount - shares.reduce((sum, share) => sum + share, 0);
  const byRemainder = exact.map((value, at) => ({ at, remainder: value - Math.floor(value) })).sort((a, b) => b.remainder - a.remainder || a.at - b.at);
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

/** A line of the month's pay: one worker, all worksites. `payroll:read`. */
export interface IPayrollLine {
  workerId: string;
  workerName: string;
  presentDays: number;
  hours: number;
  extraHours: number;
  gross: number;
  lumpSums: number;
  reimbursements: number;
  advances: number;
  carriedOwed: number;
  regularization: number;
  net: number;
  owedNext: number;
  /** What keeps the month from being right — counts: days not validated, days at no rate, tasks by the lump sum not validated. */
  unvalidatedDays: number;
  unratedDays: number;
  pendingLumpSumTasks: number;
}

/** The month's pay of the company. `payroll:read`; closing it, `payroll:manage`. */
export interface IPayrollMonth {
  /** `YYYY-MM`. */
  month: string;
  closedAt: string | null;
  closedByLabel: string | null;
  lines: IPayrollLine[];
}

/** One line of a statement: a worker's days on a task of a worksite, at one way and rate. */
export interface IPayStatementLine {
  worksiteId: string;
  worksiteName: string;
  taskId: string | null;
  taskLabel: string | null;
  payMode: PayMode;
  rate: number;
  days: number;
  hours: number;
  amount: number;
}

/** A worker's month, line by line. Not a legal payslip until the accountant has said what it holds (docs/21). */
export interface IPayStatement {
  workerId: string;
  workerName: string;
  month: string;
  closedAt: string | null;
  lines: IPayStatementLine[];
  lumpSums: { taskId: string; taskLabel: string; worksiteName: string; validatedOn: string; amount: number }[];
  advances: { expenseId: string; date: string; amount: number; givenByLabel: string | null }[];
  reimbursements: { expenseId: string; date: string; amount: number }[];
  regularizations: { month: string; amount: number }[];
  carriedOwed: number;
  gross: number;
  net: number;
  owedNext: number;
}
