import { roundMinor } from '../money/money';

/** How long a schedule's own words may be. */
export const CONTRACT_ITEM_NUMBER_MAX = 30;
export const CONTRACT_ITEM_UNIT_MAX = 12;
export const CONTRACT_ITEM_LABEL_MAX = 500;

/** « 3.2.1 », however it was typed: no stray spaces around or inside. */
export function normalizeItemNumber(number: string): string {
  return number.trim().replace(/\s+/g, ' ');
}

/** A quantity to the thousandth, the way every quantity is stored. */
function toThousandth(quantity: number): number {
  return Math.round(quantity * 1000) / 1000;
}

/**
 * What a quantity is worth at a unit price, in the currency's smallest unit —
 * rounded once, here, so that a line, a task and a statement add up alike.
 */
export function lineValue(quantity: number, unitPrice: number): number {
  return roundMinor(quantity * unitPrice);
}

export interface IItemAllocation {
  allocated: number;
  overAllocated: boolean;
}

/**
 * How much of an item the tasks share between them. Sharing out more than the
 * contract holds is allowed — the site often knows better than the schedule —
 * but it is said.
 */
export function itemAllocation(contractQuantity: number, planned: readonly number[]): IItemAllocation {
  const allocated = toThousandth(planned.reduce((sum, quantity) => sum + quantity, 0));
  return { allocated, overAllocated: allocated > toThousandth(contractQuantity) };
}
