/**
 * A task's duration from its crews' rates (docs/02 §3.3): quantity ÷ rate.
 * Days are calendar days, as everywhere in the planning (`schedule.ts`): a
 * planned day is a day.
 */

export interface IRatedShare {
  contractItemId: string;
  plannedQuantity: number;
  /** In the item's unit a day; null when nobody said. */
  dailyRate: number | null;
}

export interface ITaskDuration {
  /** Days the task takes, at least one. */
  days: number;
  /** The share that takes longest, and so sets them. */
  setBy: string;
}

/** Days one share takes: its quantity over its rate, a started day counted whole. */
export function shareDays(plannedQuantity: number, dailyRate: number): number {
  // The quantity and the rate are kept to the thousandth: compared in
  // thousandths, 10 ÷ 0.1 is 100 days, not 101.
  const quantity = Math.round(plannedQuantity * 1000);
  const rate = Math.round(dailyRate * 1000);
  return Math.max(1, Math.ceil(quantity / rate));
}

/**
 * How long a task lasts: the longest of its shares, as the crews of one task
 * work side by side. Null when no share has both a quantity and a rate — the
 * planning's own dates stand.
 */
export function durationFromRates(shares: readonly IRatedShare[]): ITaskDuration | null {
  let longest: ITaskDuration | null = null;
  for (const share of shares) {
    if (share.dailyRate === null || share.dailyRate <= 0 || share.plannedQuantity <= 0) {
      continue;
    }
    const days = shareDays(share.plannedQuantity, share.dailyRate);
    if (longest === null || days > longest.days) {
      longest = { days, setBy: share.contractItemId };
    }
  }
  return longest;
}
