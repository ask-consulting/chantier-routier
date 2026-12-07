import type { PayrollDay } from '@chantia/shared';

/** A day present of the roll call, as the pay reads it: with the names it is shown under. */
export interface PayrollDayRow extends PayrollDay {
  workerId: string;
  workerName: string;
  worksiteName: string;
  taskLabel: string | null;
}

/**
 * What the month's pay is made of (docs/21). Scoped to the caller's company
 * by the tenant filter; every worksite of it, whoever's they are.
 */
export interface PayrollPort {
  /** The days present between two dates, `YYYY-MM-DD` inclusive — of one worker, or of all. */
  presentDays(first: string, last: string, workerId?: string): Promise<PayrollDayRow[]>;
  /** Advances of the period with no worker, not cancelled, in millimes. Every advance has none yet. */
  unassignedAdvances(first: string, last: string): Promise<number>;
}

export const PAYROLL_PORT = Symbol('PayrollPort');
