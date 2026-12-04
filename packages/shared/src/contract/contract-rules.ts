/** How long a schedule's own words may be. */
export const CONTRACT_ITEM_NUMBER_MAX = 30;
export const CONTRACT_ITEM_UNIT_MAX = 12;
export const CONTRACT_ITEM_LABEL_MAX = 500;
/** A unit price, in the smallest unit: a billion dinars is already absurd. */
export const CONTRACT_UNIT_PRICE_MAX = 1_000_000_000_000;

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
 * rounded once, here, half up, so that a line, a task and a statement add up
 * alike. In whole numbers: a quantity has three decimals, so thousandths ×
 * price is exact in a bigint, where `quantity * unitPrice` in floating point
 * drifts as soon as the product nears 2^53.
 */
export function lineValue(quantity: number, unitPrice: number): number {
  const thousandths = BigInt(Math.round(quantity * 1000)) * BigInt(unitPrice);
  return Number((thousandths + 500n) / 1000n);
}

/** Whether a value can be stored and added up without losing a millime. */
export function isSafeValue(quantity: number, unitPrice: number): boolean {
  return lineValue(quantity, unitPrice) <= Number.MAX_SAFE_INTEGER;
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
