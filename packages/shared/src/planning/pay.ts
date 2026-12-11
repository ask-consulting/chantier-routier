import { PayMode } from '../enums/plan.enums';

/** The working day a daily rate stands for, until each worker carries their own. */
export const HOURS_PER_DAY = 8;

/** The working days a monthly salary stands for, whatever the month: the Tunisian 26 (docs/21). */
export const SALARY_DAYS = 26;

/**
 * The rate a new assignment proposes, from the worker's hourly rate, in the
 * currency's smallest unit. `null` by the task: a lump sum has no default, it
 * is agreed for that task.
 */
export function defaultTaskRate(payMode: PayMode, hourlyRate: number): number | null {
  switch (payMode) {
    case PayMode.HOUR:
      return hourlyRate;
    case PayMode.DAY:
      return hourlyRate * HOURS_PER_DAY;
    case PayMode.TASK:
      return null;
    // By the month the rate is the file's salary, never one worked out from an hour.
    case PayMode.MONTH:
      return null;
  }
}

/**
 * Whether a worker can be paid this way while attached to the worksite on no
 * task: by the day, the hour or the month. A lump sum is agreed for a task, and there is
 * none.
 */
export function isWorksitePayMode(payMode: PayMode): boolean {
  return payMode === PayMode.DAY || payMode === PayMode.HOUR || payMode === PayMode.MONTH;
}
