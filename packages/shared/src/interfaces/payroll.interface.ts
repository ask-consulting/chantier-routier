import type { PayMode } from '../enums/plan.enums';

/**
 * The month's pay and a worker's statement (docs/21). Amounts in millimes;
 * days `YYYY-MM-DD`, months `YYYY-MM` on the site's clock (Africa/Tunis).
 *
 * The routes — each under `payroll:read` alone, never a sum of `budget:read`
 * (a caller with the budget of every worksite and no `payroll:read`: 403).
 * `payroll:read` and `payroll:manage` are company privileges: held on every
 * worksite only; a profile on a list carrying one is refused (400
 * `access.errors.companyWideProfile`), and a list access never grants them.
 *
 * - `GET /payroll/rates`: `IWorkerRate[]`, every worker not deleted, active or
 *   not, by name. The only place a worker's current rate is read.
 * - `GET /workers/:id/rate-history`: `IRateChange[]`, every worksite.
 * - `GET /payroll/:month`: `IPayrollMonth`.
 * - `GET /payroll/:month/workers/:workerId`: `IPayStatement`; 404 for a worker
 *   of no line of the month and no advance.
 * - `POST /payroll/:month/close` (`payroll:manage`): 200 `IPayrollMonth`, closed;
 *   409 `alreadyClosed`; 409 `notReady`, field `month`:
 *   - days of the month not validated, or at no rate (docs/21, q. 10);
 *   - the month not over yet on the site's clock — days may still come;
 *   - once a month is closed, the months close in order, no gap: one after
 *     a month still open is refused (the first ever closed may be any).
 *   A lump sum waiting for its amount does not hold it: it is paid in the
 *   month of its date, once known. A closed month is never opened again.
 * A month not begun yet: 400 `invalidMonth`, as a malformed one.
 *
 * A closed month reads what was frozen when it closed: each line's totals,
 * each lump sum paid — never paid again in another month — and what is owed
 * carried to the next month (`carriedOwed`). Its statement's detail (days,
 * advances) is worked out again, and `recomputedDiffers` says when it no
 * longer adds up to the frozen totals: the difference is then paid on the
 * first month open (`regularization`, step D2), by the month it corrects
 * (`IPayStatement.regularizations`) — and frozen with that month.
 */

/** A worker's current rate, the one of their file — `null` while still to be set. */
export interface IWorkerRate {
  workerId: string;
  hourlyRate: number | null;
}

export const PAYROLL_ERRORS = {
  invalidMonth: 'payroll.errors.invalidMonth',
  notReady: 'payroll.errors.notReady',
  alreadyClosed: 'payroll.errors.alreadyClosed',
} as const;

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
  /** Advances of the month entered with no worker — the old ones (docs/21): out of the pay, said, and led to the expenses. */
  unassignedAdvances: number;
  /**
   * Whether it may be closed now, and why not — for the screen to say so on
   * its button. Worked out on reading: the closing's 409 stays the guard.
   * Optional only so the fixtures from before still type; the API sends it.
   */
  closable?: IPayrollClosable;
}

/**
 * Why a month may not be closed: closed already; not over yet on the site's
 * clock; before the last month closed — never closed after it; a month before
 * it still open, once one is closed; days of it not validated or at no rate.
 */
export type PayrollNotClosable = 'alreadyClosed' | 'notOver' | 'beforeLastClosed' | 'previousOpen' | 'daysPending';

export interface IPayrollClosable {
  ok: boolean;
  /** Set when `ok` is false: the first reason met, in the order of the type. */
  reason?: PayrollNotClosable;
}

/**
 * One line of a statement: a worker's days on a task of a worksite, at one way
 * and rate, validated or not. `amount` is what the days are worth at the frozen
 * rate; only validated lines enter the gross — the others wait for the foreman.
 */
export interface IPayStatementLine {
  worksiteId: string;
  worksiteName: string;
  taskId: string | null;
  taskLabel: string | null;
  /** Null for a day present recorded with no way of paying: at no rate, counted 0. */
  payMode: PayMode | null;
  /** Null for days at no rate: counted 0, never an invented one. */
  rate: number | null;
  /** False: days not validated yet — shown, not paid until they are. */
  validated: boolean;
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
  /** `worksiteName`: the worksite the advance was entered on — optional only so the fixtures from before still type; the API sends it. */
  advances: { expenseId: string; date: string; amount: number; givenByLabel: string | null; worksiteName?: string }[];
  /** Paid back through this month's pay (`via: payroll`, step E), not cancelled — by the day paid. */
  reimbursements: { id: string; paidOn: string; amount: number }[];
  regularizations: { month: string; amount: number }[];
  carriedOwed: number;
  gross: number;
  net: number;
  owedNext: number;
  /**
   * A closed month only: true when its detail, worked out again, no longer
   * comes to the totals frozen when it closed — a day corrected, an advance
   * cancelled since. The totals shown stay the frozen ones. False on an open
   * month. Optional only so the fixtures from before still type; the API
   * sends it.
   */
  recomputedDiffers?: boolean;
}
