import type { PayBasis, PayMode, SalaryChangeRule } from '../enums/plan.enums';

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
  /** By the hour only: `null` for a worker paid by the day or the month (docs/21). */
  hourlyRate: number | null;
  /** The file's way of paying, `null` while to be set. Sent by the API since the monthly pay (docs/21). */
  payBasis?: PayBasis | null;
  /** In millimes, by `payBasis`: the hour, the day, or the monthly salary. */
  rate?: number | null;
}

export const PAYROLL_ERRORS = {
  invalidMonth: 'payroll.errors.invalidMonth',
  /** 409: the export of a month still open — only a closed month's figures leave the application (docs/34 §3.3). */
  notClosed: 'payroll.errors.notClosed',
  /** 400: an employer charge rate outside 0..`EMPLOYER_CHARGE_RATE_MAX_BP`: field `employerChargeRateBp`, `params: { max }`. */
  chargeRateRange: 'payroll.errors.chargeRateRange',
  notReady: 'payroll.errors.notReady',
  alreadyClosed: 'payroll.errors.alreadyClosed',
  /**
   * The month and the file disagree: another way (hour, day, task) asked for a
   * worker paid by the month, the month asked for one who is not, a raise on
   * their assignment (the salary is the file's), or their basis changed while
   * assigned another way. Field `payMode`, or `pay.payBasis` on the file.
   */
  monthlyWorkerMode: 'payroll.errors.monthlyWorkerMode',
  /** The amount worked out changed since the screen read it: field `computedAmount`, `params: { computed }`. */
  computedChanged: 'payroll.errors.computedChanged',
  /** An amount kept other than the one worked out, with no reason: field `reason`. */
  reasonRequired: 'payroll.errors.reasonRequired',
  /** A reason past `PAYROLL_REASON_MAX`: field `reason`, `params: { max }`. */
  reasonTooLong: 'payroll.errors.reasonTooLong',
  /** A line of a closed month validated: field `month`. */
  monthClosed: 'payroll.errors.monthClosed',
  /** A month closed with lines still proposed: field `month`, `params: { workers: { workerId, workerName }[] }`, by name. */
  linesToValidate: 'payroll.errors.linesToValidate',
  /** An amount kept that is not whole millimes from −`PAYROLL_AMOUNT_MAX` to `PAYROLL_AMOUNT_MAX`: field `retainedAmount`, `params: { max }`. */
  retainedAmountInvalid: 'payroll.errors.retainedAmountInvalid',
  /** 403: the caller's account is the worker of the line — nobody validates their own pay. Field `workerId`. */
  ownLine: 'payroll.errors.ownLine',
  /** `hourlyRate` and `pay` sent together: field `pay`. */
  payAndHourlyRate: 'payroll.errors.payAndHourlyRate',
  /** `hourlyRate` sent for a worker paid by the month — it never makes them paid by the hour again: field `hourlyRate`. */
  hourlyRateOnMonthly: 'payroll.errors.hourlyRateOnMonthly',
  /** `hourlyRate` sent for a worker paid by the day — an old client: it never makes them paid by the hour: field `hourlyRate`. */
  hourlyRateOnDaily: 'payroll.errors.hourlyRateOnDaily',
  /** A rate that is not whole millimes above 0, at most `PAYROLL_AMOUNT_MAX`: field `pay.rate`, or `hourlyRate` on the old path; `params: { max }`. */
  rateInvalid: 'payroll.errors.rateInvalid',
  /** A new pay from a day before the site's today (`siteToday`): field `pay.effectiveFrom`. */
  effectiveFromPast: 'payroll.errors.effectiveFromPast',
  /** Another way of paying (`pay.payBasis`) dated later than today: it starts today, field `pay.effectiveFrom`. */
  basisChangeFromToday: 'payroll.errors.basisChangeFromToday',
} as const;

/** The longest reason of an amount corrected or a pay changed, in characters (`plainTextLength`). */
export const PAYROLL_REASON_MAX = 500;

/** The largest amount a line keeps or a rate is, in millimes: a million dinars. */
export const PAYROLL_AMOUNT_MAX = 1_000_000_000;

/**
 * A line of the month's pay is proposed, then validated (docs/21): the
 * accountant keeps the amount worked out, or one corrected with its reason.
 * A line validated comes back to `proposed` when what it is worked out from
 * changes (a day corrected, a rate changed) — its last validation kept, to
 * show the gap.
 */
export type PayrollLineStatus = 'proposed' | 'validated';

/** The accountant's validation of a line, as kept: never changed, replaced by the next. */
export interface IPayrollLineValidation {
  /** The month's own base as it was worked out when validated. */
  computedAmount: number;
  /** The base kept: the same, or the one corrected. */
  retainedAmount: number;
  /** Required when the two differ. */
  reason: string | null;
  by: { id: string; label: string } | null;
  /** ISO 8601 instant. */
  at: string;
}

/**
 * `POST /payroll/:month/lines/:workerId/validate` (`payroll:validate`), 200
 * `IPayrollLine`. Refused, in this order:
 * - by `payrollValidationProblem`, the same on the screen: `retainedAmount`
 *   not whole millimes from −`PAYROLL_AMOUNT_MAX` to `PAYROLL_AMOUNT_MAX` (400
 *   `retainedAmountInvalid`) — below 0 when the advances pass what was
 *   earned: the net stays at 0, the rest owed next month (`owedNext`) —
 *   a reason too long or missing (400);
 * - the caller's account linked to the line's worker: 403 `ownLine`
 *   (provisional decision of the tech lead, 2026-12-11);
 * - a worker of no line of the month: 404; a closed month: 409 `monthClosed`;
 * - `computedAmount` is the one the screen read: worked out again under the
 *   month's lock, it may have changed — 409 `computedChanged` with the new
 *   one, nothing written.
 *
 * At the closing, under the same lock, every line is worked out again: one
 * whose amount changed comes back to `proposed`, and `linesToValidate` names
 * those still proposed.
 */
export interface IValidatePayrollLine {
  computedAmount: number;
  retainedAmount: number;
  /** A `PlainText` for the API: no control character, no direction mark (400). */
  reason?: string;
}

/**
 * `GET /payroll/settings` (`payroll:read`), `PUT` (`payroll:manage` on every
 * worksite): 200 `IPayrollSettings`. In the `PUT`, `salaryChangeRule` is
 * required; `employerChargeRateBp` left out keeps the rate, `null` clears
 * it, otherwise a whole number from 0 to `EMPLOYER_CHARGE_RATE_MAX_BP` — else
 * 400 `chargeRateRange`, `params.max`. A closed month keeps the rate of its
 * closing: changing it later touches neither its amounts nor its export.
 */
export interface IPayrollSettings {
  /** A salary changed within a month (docs/21): frozen with the month at its closing. */
  salaryChangeRule: SalaryChangeRule;
  /**
   * The employer charge rate in basis points (2575 = 25,75 %), entered by the
   * company from what its accountant says; `null`: not set. Never a default,
   * never a suggestion (docs/34 §4.2). Optional until the API sends it: made
   * required once C8 is live, not before — the API of develop does not send
   * it yet, nor the lines' `employerCharges`/`employerCost`, nor `lastExport`.
   */
  employerChargeRateBp?: number | null;
}

/** The highest employer charge rate: 100 %, in basis points. */
export const EMPLOYER_CHARGE_RATE_MAX_BP = 10_000;

/** An employer charge rate the API keeps: whole basis points, 0 to `EMPLOYER_CHARGE_RATE_MAX_BP` — the DTO and the form read the same bound. */
export const isEmployerChargeRate = (bp: unknown): bp is number => Number.isInteger(bp) && (bp as number) >= 0 && (bp as number) <= EMPLOYER_CHARGE_RATE_MAX_BP;

/** The last export of a month (docs/34 §5): when, by whom — read from the directory — and how many lines. */
export interface IPayrollLastExport {
  at: string;
  /** `null`: the author's account was erased — said « exporté le … », with no name. No account id, ever. */
  byLabel: string | null;
  lines: number;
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
  /** The employer charges and cost of the line (docs/34 §4, `employerCostOf`); `null`: rate not set. Optional until the API sends them. */
  employerCharges?: number | null;
  employerCost?: number | null;
  /**
   * The month's pay validated line by line (docs/21, « Mode de paie »):
   * optional until the API sends them.
   *
   * - `computedAmount`: the month's own base, worked out now — gross + lump
   *   sums + reimbursements − advances; never what is carried or regularized,
   *   which come of other months.
   * - `net` and `owedNext` start from the base kept: the validation's
   *   `retainedAmount` on a line `validated`, `computedAmount` on a line
   *   `proposed` — even one come back to it.
   */
  payBasis?: PayBasis | null;
  status?: PayrollLineStatus;
  computedAmount?: number;
  validation?: IPayrollLineValidation | null;
  /** Absences recorded with no reason: held back from nothing, said, for the accountant to settle. */
  untypedAbsences?: number;
  /** Days a « Present » took a whole day of absence off (`absenceAfter`): shown, for the accountant to check. */
  absencesRemovedByPresence?: number;
}

/** The month's pay of the company. `payroll:read`; closing it, `payroll:manage`. */
export interface IPayrollMonth {
  /** `YYYY-MM`. */
  month: string;
  closedAt: string | null;
  /** Who closed it, named when read: `null` while open, or once their account is erased. */
  closedByLabel: string | null;
  lines: IPayrollLine[];
  /** Advances of the month entered with no worker — the old ones (docs/21): out of the pay, said, and led to the expenses. */
  unassignedAdvances: number;
  /** The month's employer charge rate: frozen once closed, the current one before; `null`: not set. Optional until the API sends it. */
  employerChargeRateBp?: number | null;
  /** The month's last export; `null`: never exported. Optional until the API sends it. */
  lastExport?: IPayrollLastExport | null;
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
 * it still open, once one is closed; days of it not validated or at no rate;
 * lines of it still proposed (docs/21: once the API validates lines).
 */
export type PayrollNotClosable = 'alreadyClosed' | 'notOver' | 'beforeLastClosed' | 'previousOpen' | 'daysPending' | 'linesToValidate';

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
