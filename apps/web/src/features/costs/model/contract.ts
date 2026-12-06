/**
 * PROVISIONAL — the cost screens' shapes as docs/20 describes them, until the
 * back writes the contract in `@chantia/shared`. Two reads, never one with
 * fields masked by role (docs/20, « Les droits »): what is physical, and what
 * is money. Same names expected; then this file goes.
 */

export type CostPost = 'labor' | 'materials' | 'equipment' | 'subcontracting' | 'other';
export const COST_POSTS: readonly CostPost[] = ['labor', 'materials', 'equipment', 'subcontracting', 'other'];

/** A physical alert: no amount in it, ever — it goes to whoever reads the worksite. */
export type QuantityAlert =
  | { kind: 'late'; taskLabel: string | null; plannedEnd: string; forecastEnd: string | null }
  | { kind: 'controlMissing'; taskLabel: string; plannedStart: string }
  | { kind: 'overconsumption'; materialLabel: string; unit: string; received: number; needed: number };

/** The physical read: `worksite:read` or `material:read`. No amount. */
export interface IWorksiteProgressSummary {
  worksiteId: string;
  /** 0 to 100, the plan's progress. */
  progress: number;
  plannedEndDate: string | null;
  /** At the current pace (docs/20, question 6); null with no progress yet. */
  forecastEndDate: string | null;
  /** Built on less than 10 % of progress. */
  fragile: boolean;
  alerts: QuantityAlert[];
}

/** A money alert: only on the money read, never to one without `budget:read`. */
export interface AmountAlert {
  kind: 'overrun' | 'nearOverrun' | 'drift';
  scope: 'worksite' | 'post' | 'task';
  post: CostPost | null;
  taskLabel: string | null;
  actual: number;
  budget: number;
}

/** The money read: `budget:read` on the worksite, 403 otherwise. Amounts in the smallest unit. */
export interface IWorksiteCostSummary {
  worksiteId: string;
  posts: Record<CostPost, { actual: number; budget: number | null }>;
  actualCost: number;
  budget: number | null;
  /** Ordered and not received, machine days still to come: never added to the cost to date. */
  committed: { materials: number; equipment: number };
  /** Null with no schedule of items: no margin is said at 0. */
  marginToDate: number | null;
  expectedMargin: number | null;
  forecastCost: number | null;
  alerts: AmountAlert[];
  /** What was not entered: counts, each leading where to complete it. */
  gaps: { unratedDays: number; unpricedAssignments: number; unvalidatedDays: number; unassignedEntries: number; unpricedDeliveries: number };
}
