import type { AmountAlert, QuantityAlert } from './contract';

/** The part of a budget spent, in whole percent; none without a budget. */
export function spentShare(actual: number, budget: number | null): number | null {
  return budget === null || budget <= 0 ? null : Math.round((actual / budget) * 100);
}

const AMOUNT_RANK: Record<AmountAlert['kind'], number> = { overrun: 0, drift: 1, nearOverrun: 2 };
const SCOPE_RANK: Record<AmountAlert['scope'], number> = { worksite: 0, post: 1, task: 2 };
const QUANTITY_RANK: Record<QuantityAlert['kind'], number> = { late: 0, controlMissing: 1, overconsumption: 2 };

/** The gravest first: an overrun before a drift before a near one; the worksite before a post before a task. */
export function byGravity(alerts: readonly AmountAlert[]): AmountAlert[] {
  return [...alerts].sort((a, b) => AMOUNT_RANK[a.kind] - AMOUNT_RANK[b.kind] || SCOPE_RANK[a.scope] - SCOPE_RANK[b.scope]);
}

export function quantitiesByGravity(alerts: readonly QuantityAlert[]): QuantityAlert[] {
  return [...alerts].sort((a, b) => QUANTITY_RANK[a.kind] - QUANTITY_RANK[b.kind]);
}

/** The gaps to show, each with where it is completed — none at 0. */
export const GAP_LINKS = {
  unratedDays: '/team',
  unvalidatedDays: '/team',
  unpricedAssignments: '/equipment',
  unpricedDeliveries: '/purchases',
  unassignedEntries: '/expenses',
} as const;
