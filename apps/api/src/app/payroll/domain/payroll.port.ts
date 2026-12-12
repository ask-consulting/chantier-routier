import type { DatedSalary, IPayrollLine, MonthlyDay, PayBasis, PayrollDay, SalaryChangeRule } from '@chantia/shared';

/** A day present of the roll call, as the pay reads it: with the names it is shown under. */
export interface PayrollDayRow extends PayrollDay {
  workerId: string;
  workerName: string;
  /** The way the worker's file pays them, as it reads now; `null` while still to be set. */
  payBasis: PayBasis | null;
  worksiteName: string;
  taskLabel: string | null;
  /** The day's task is done (at 100 %): its lump sum is no longer pending. */
  taskCompleted: boolean;
}

/**
 * A worker's lump sum on a task done in the period (docs/21, question 3,
 * option 1 of the tech lead): their own, whole. `amount` null when nothing
 * says it — never an invented one.
 */
export interface LumpSumDue {
  workerId: string;
  workerName: string;
  taskId: string;
  taskLabel: string;
  worksiteName: string;
  /** `YYYY-MM-DD`, on the site's clock. */
  completedOn: string;
  amount: number | null;
}

/** An advance given to a worker in the period (docs/21 §3), not cancelled: off their net. */
export interface AdvanceGiven {
  expenseId: string;
  workerId: string;
  workerName: string;
  /** `YYYY-MM-DD`, the day it was given: a day of the calendar, as entered. */
  date: string;
  /** Millimes. */
  amount: number;
  /** Who entered it, named as then; null on the rows from before. */
  givenByLabel: string | null;
  /** The worksite it was entered on. */
  worksiteName: string;
}

/** What a worker still owed when the month before closed: off this month's net. */
export interface CarriedOwed {
  workerId: string;
  workerName: string;
  amount: number;
}

/** A lump sum with its amount: what a closing freezes, paid once and never again. */
export type LumpSumPaid = LumpSumDue & { amount: number };

/**
 * What a worker's closed month comes to now and did not when it closed, paid
 * on the first month open (docs/21, step D2) — negative when it had paid too
 * much. Frozen with that month when it closes, by the month it corrects.
 */
export interface RegularizationDue {
  workerId: string;
  workerName: string;
  /** `YYYY-MM`: the closed month it corrects. */
  sourceMonth: string;
  amount: number;
}

/**
 * A worker paid by the month in the period (docs/21): the salary their file
 * pays from the day it does, and their validated days, present or not, that
 * the month withholds from. Paid whether they were on the roll call or not.
 */
export interface MonthlyWorker {
  workerId: string;
  workerName: string;
  /** The file's salaries from the day they start, every stretch by the month; `0` from a change to another way. */
  history: DatedSalary[];
  /** The last day paid: the day the worker was deleted; `null`: not deleted. */
  endsOn: string | null;
  /** Validated lines of the roll call, one per worksite and date. */
  days: MonthlyDay[];
  /** The dates of absences not validated yet, whatever their kind: what they withhold is not known, so the month is not closed. */
  pendingAbsences: string[];
}

/** What the monthly pay of a period is worked out from. */
export interface MonthlyPayroll {
  workers: MonthlyWorker[];
  /** A whole day of absence a « Present » took off (docs/21, step B): by worker and date, as the traces say. */
  removedByPresence: { workerId: string; date: string }[];
}

/** A closed month, as it was frozen (docs/21, steps D1 and D2). */
export interface FrozenMonth {
  /** `YYYY-MM`. */
  month: string;
  closedAt: Date;
  /** Who closed it — named when read, never kept by name; null once the account is erased. */
  closedById: string | null;
  /** The company's rule as it was when the month closed. */
  salaryChangeRule: SalaryChangeRule;
  lines: IPayrollLine[];
  lumpSums: LumpSumPaid[];
  /** What it paid to correct the closed months before it. */
  regularizations: RegularizationDue[];
}

/**
 * - `changed`: another month closed since the pay was worked out — what it
 *   carries may differ: worked out again before closing, never frozen as is.
 */
export type ClosingOutcome = 'closed' | 'alreadyClosed' | 'outOfOrder' | 'changed';

/**
 * What the month's pay is made of (docs/21). Scoped to the caller's company
 * by the tenant filter; every worksite of it, whoever's they are.
 */
export interface PayrollPort {
  /** The days present between two dates, `YYYY-MM-DD` inclusive — of one worker, or of all. */
  presentDays(first: string, last: string, workerId?: string): Promise<PayrollDayRow[]>;
  /**
   * The lump sums falling due in the period: lowest tasks done in it, one per
   * worker paid by the task on it — never one already paid in a closed month.
   */
  lumpSumsDue(first: string, last: string, workerId?: string): Promise<LumpSumDue[]>;
  /** The advances given in the period to a worker — of one worker, or of all — not cancelled, by day. */
  advancesGiven(first: string, last: string, workerId?: string): Promise<AdvanceGiven[]>;
  /** Advances of the period with no worker — those from before step C — not cancelled, in millimes. */
  unassignedAdvances(first: string, last: string): Promise<number>;
  /**
   * The workers paid by the month in the period, `YYYY-MM-DD` inclusive, and
   * the whole days a « Present » took off — of one worker, or of all. A fixed
   * number of reads, however many workers.
   */
  monthlyPayroll(first: string, last: string, workerId?: string): Promise<MonthlyPayroll>;
  /** The company's rule for a salary changed within a month: `prorata` until set. */
  salaryChangeRule(): Promise<SalaryChangeRule>;
  /** Every month closed, oldest first, as frozen — one worker's rows only, when named. */
  closedMonths(workerId?: string): Promise<FrozenMonth[]>;
  /**
   * Freezes the month, in one transaction under the company's lock: refused
   * when closed already, or when it does not follow the last month closed
   * (the first one may be any).
   */
  /** The latest month closed, `YYYY-MM`, or null when none is. */
  lastClosed(): Promise<string | null>;
  /** `seenLast`: the last month closed when the lines were worked out — checked again under the lock. */
  close(
    month: string,
    closing: {
      organizationId: string;
      by: { id: string };
      at: Date;
      seenLast: string | null;
      /** The rule the lines were worked out with, frozen with the month. */
      salaryChangeRule: SalaryChangeRule;
      lines: IPayrollLine[];
      lumpSums: LumpSumPaid[];
      regularizations: RegularizationDue[];
    },
  ): Promise<ClosingOutcome>;
}

export const PAYROLL_PORT = Symbol('PayrollPort');
