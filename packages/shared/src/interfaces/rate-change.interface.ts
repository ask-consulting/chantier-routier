import { PayMode, RateChangeScope } from '../enums/plan.enums';

/**
 * One line of a worker's rate history: a rate set or changed, on their file,
 * a worksite or a task, and from which day it applies. The first line of each
 * is the rate they started on (`previousRate` is `null`).
 */
export interface IRateChange {
  id: string;
  workerId: string;
  scope: RateChangeScope;
  worksiteId: string | null;
  worksiteName: string | null;
  taskId: string | null;
  taskLabel: string | null;
  payMode: PayMode;
  /** In the currency's smallest unit. `null` on the first line. */
  previousRate: number | null;
  rate: number;
  /** `YYYY-MM-DD`: the first day paid at this rate. */
  effectiveFrom: string;
  reason: string | null;
  /** The account that made the change, when there was one. */
  changedById: string | null;
  createdAt: string;
}

/** A raise, or any change of rate, on an attachment or an assignment. */
export interface IChangeRate {
  /** In the currency's smallest unit. */
  rate: number;
  /** Changes the way of paying too, when given. */
  payMode?: PayMode;
  /** `YYYY-MM-DD`, today or later; today by default. */
  effectiveFrom?: string;
  reason?: string;
}
