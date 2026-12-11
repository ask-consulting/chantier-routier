import type { IWorksiteCosts } from '@chantia/shared';
import { isUuid } from '@/shared/lib/uuid';

/**
 * What a worksite costs, against its budget, as the phone holds it — in
 * memory only, never on the phone (no amount read is kept there). Taken
 * field by field the moment the API answers: a field the API adds one day
 * never reaches the query's cache.
 */
export interface SiteCosts {
  laborCost: number;
  expensesCost: number;
  equipmentCost: number;
  purchasesCost: number;
  actualCost: number;
  totalBudget: number | null;
  /** `totalBudget − actualCost`: positive under budget, negative over it. */
  variance: number | null;
  /** Counts, not amounts: days worked at no rate, machines booked at no price — both counted 0. */
  unratedDays: number;
  unpricedAssignments: number;
}

export const siteCosts = (costs: IWorksiteCosts): SiteCosts => ({
  laborCost: costs.laborCost,
  expensesCost: costs.expensesCost,
  equipmentCost: costs.equipmentCost,
  purchasesCost: costs.purchasesCost,
  actualCost: costs.actualCost,
  totalBudget: costs.totalBudget,
  variance: costs.variance,
  unratedDays: costs.unratedDays,
  unpricedAssignments: costs.unpricedAssignments,
});

export const isWorksiteId = isUuid;
