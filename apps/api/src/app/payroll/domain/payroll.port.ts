import type { PayrollDay } from '@chantia/shared';

/** A day present of the roll call, as the pay reads it: with the names it is shown under. */
export interface PayrollDayRow extends PayrollDay {
  workerId: string;
  workerName: string;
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
}

/**
 * What the month's pay is made of (docs/21). Scoped to the caller's company
 * by the tenant filter; every worksite of it, whoever's they are.
 */
export interface PayrollPort {
  /** The days present between two dates, `YYYY-MM-DD` inclusive — of one worker, or of all. */
  presentDays(first: string, last: string, workerId?: string): Promise<PayrollDayRow[]>;
  /** The lump sums falling due in the period: lowest tasks done in it, one per worker paid by the task on it. */
  lumpSumsDue(first: string, last: string, workerId?: string): Promise<LumpSumDue[]>;
  /** The advances given in the period to a worker — of one worker, or of all — not cancelled, by day. */
  advancesGiven(first: string, last: string, workerId?: string): Promise<AdvanceGiven[]>;
  /** Advances of the period with no worker — those from before step C — not cancelled, in millimes. */
  unassignedAdvances(first: string, last: string): Promise<number>;
}

export const PAYROLL_PORT = Symbol('PayrollPort');
