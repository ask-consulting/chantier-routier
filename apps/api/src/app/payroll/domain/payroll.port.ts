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

/**
 * What the month's pay is made of (docs/21). Scoped to the caller's company
 * by the tenant filter; every worksite of it, whoever's they are.
 */
export interface PayrollPort {
  /** The days present between two dates, `YYYY-MM-DD` inclusive — of one worker, or of all. */
  presentDays(first: string, last: string, workerId?: string): Promise<PayrollDayRow[]>;
  /** The lump sums falling due in the period: lowest tasks done in it, one per worker paid by the task on it. */
  lumpSumsDue(first: string, last: string, workerId?: string): Promise<LumpSumDue[]>;
  /** Advances of the period with no worker, not cancelled, in millimes. Every advance has none yet. */
  unassignedAdvances(first: string, last: string): Promise<number>;
}

export const PAYROLL_PORT = Symbol('PayrollPort');
