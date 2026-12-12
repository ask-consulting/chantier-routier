import { IWorksiteCosts } from '../interfaces/worksite.interface';
import { dayCost, type PaidDay } from '../pay/rates';
import { purchaseLineTotal } from '../purchases/purchase-rules';

/** Every amount here is a whole number of the smallest unit: see `money.ts`. */

/**
 * A day of the roll call reduced to what the labor cost needs: the rate frozen
 * on it when it was recorded — never the worker's rate of today.
 */
export type TimesheetCost = PaidDay;

/** An expense reduced to what the cost computation needs. */
export interface ExpenseCost {
  amount: number;
}

/** A subcontract reduced to its cost (docs/35 §3.5): the last statement's amount, 0 without one — never what is paid. */
export interface SubcontractCost {
  certified: number;
}

/**
 * A machine's stay on the worksite, reduced to its cost — the one stored on
 * the assignment, computed from the pricing agreed when it was made (see
 * `equipmentCostOverPeriod`). Never recomputed here at today's rates.
 */
export interface EquipmentAssignmentCost {
  cost: number;
  /** False when the agreed pricing had no price (`isPriced`): its cost of 0 is short. */
  priced?: boolean;
}

/**
 * A line of a delivery, reduced to its cost: the quantity received, at the
 * unit price of its order line — the price agreed when the order was issued.
 */
export interface PurchaseCost {
  quantity: number;
  unitPrice: number;
}

export interface CalculateActualCostInput {
  worksiteId: string;
  timesheets: TimesheetCost[];
  /** Not cancelled, and paying no subcontract. */
  expenses: ExpenseCost[];
  /** Absent means none. */
  subcontracts?: SubcontractCost[];
  /** Absent means none — callers that predate equipment keep working. */
  equipment?: EquipmentAssignmentCost[];
  /** Every delivery line received on the worksite. Absent means none. */
  purchases?: PurchaseCost[];
  totalBudget?: number | null;
}

/**
 * Labor cost = Σ the cost of each day, at the rate frozen on it (`dayCost`),
 * each day rounded once. A raise changes the days worked after it, never the
 * ones before. See docs/03-architecture.md §5.
 */
export function calculateLaborCost(timesheets: TimesheetCost[]): number {
  return timesheets.reduce((total, day) => total + dayCost(day), 0);
}

/** Expenses cost = Σ amount, and what is certified on the subcontracts: no longer the sum of the expenses listed, whose payments of a contract are left out. */
export function calculateExpensesCost(expenses: ExpenseCost[], subcontracts: SubcontractCost[] = []): number {
  return expenses.reduce((total, e) => total + e.amount, 0) + subcontracts.reduce((total, one) => total + one.certified, 0);
}

/**
 * Equipment cost = Σ of each assignment's stored cost.
 *
 * Each covers the **whole** assigned period, future days included: an
 * assignment is a commitment — the machine is booked, and its depreciation or
 * rent runs whether or not the days have passed yet. And each is priced at
 * what was agreed when it was made: a rental that goes up later does not
 * rewrite what past worksites cost.
 */
export function calculateEquipmentCost(assignments: EquipmentAssignmentCost[]): number {
  return assignments.reduce((total, a) => total + a.cost, 0);
}

/**
 * Purchases cost = Σ over the delivery lines of quantity received × the order
 * line's unit price, each rounded once (`purchaseLineTotal`). What is ordered
 * and not received yet is not a cost: it is committed, shown apart.
 *
 * A material bought on an order and paid as an expense too would count twice:
 * an expense of materials is a purchase made **without** an order (docs/20,
 * question 3). Nothing links the two today.
 */
export function calculatePurchasesCost(lines: PurchaseCost[]): number {
  return lines.reduce((total, line) => total + purchaseLineTotal(line.quantity, line.unitPrice), 0);
}

/**
 * Actual cost = labor cost + expenses cost + equipment cost + purchases cost.
 * Pure function, reused on the server (API) and on mobile (offline computation).
 */
export function calculateActualCost(input: CalculateActualCostInput): IWorksiteCosts {
  const laborCost = calculateLaborCost(input.timesheets);
  const expensesCost = calculateExpensesCost(input.expenses, input.subcontracts);
  const equipmentCost = calculateEquipmentCost(input.equipment ?? []);
  const purchasesCost = calculatePurchasesCost(input.purchases ?? []);
  const actualCost = laborCost + expensesCost + equipmentCost + purchasesCost;
  const totalBudget = input.totalBudget ?? null;

  return {
    worksiteId: input.worksiteId,
    laborCost,
    expensesCost,
    equipmentCost,
    purchasesCost,
    actualCost,
    totalBudget,
    variance: totalBudget === null ? null : totalBudget - actualCost,
    unratedDays: input.timesheets.filter((day) => day.present && day.rate === null).length,
    unpricedAssignments: (input.equipment ?? []).filter((a) => a.priced === false).length,
  };
}
