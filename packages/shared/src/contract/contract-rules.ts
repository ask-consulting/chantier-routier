/** How long a schedule's own words may be. */
export const CONTRACT_ITEM_NUMBER_MAX = 30;
export const CONTRACT_ITEM_UNIT_MAX = 12;
export const CONTRACT_ITEM_LABEL_MAX = 500;
/**
 * The schedule's bounds, chosen so that any quantity of the schedule at any
 * price is worth a whole number of millimes JavaScript adds exactly: 10
 * million units × 900 000 dinars stays under 2^53 millimes. So the value of a
 * line needs no check: each figure has its own bound.
 */
/** A unit price, in the smallest unit: 900 000 dinars. */
export const CONTRACT_UNIT_PRICE_MAX = 900_000_000;
/** A quantity of the schedule, or of a task's share of it: ten million units. */
export const CONTRACT_QUANTITY_MAX = 10_000_000;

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

/**
 * Whether a value can be stored and added up without losing a millime —
 * always so within the bounds above: an assertion, not a rule to check.
 */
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

export interface IQuantityLine {
  /** The task's share of the item. */
  planned: number;
  /** What was recorded against it so far. */
  done: number;
  /** The item's price; 0 when still to enter. */
  unitPrice: number;
}

/**
 * A task's progress from its quantities, in whole percent: each line done to
 * at most 100 %, weighted by what it is worth — planned × price — or by its
 * quantity when none of them has a price yet. A line planned at 0 weighs
 * nothing. `null` when no line weighs anything: the progress stays as entered.
 */
export function taskProgressFromQuantities(lines: readonly IQuantityLine[]): number | null {
  const counted = lines.filter((line) => line.planned > 0);
  if (counted.length === 0) {
    return null;
  }
  const byValue = counted.some((line) => line.unitPrice > 0);
  const weightOf = (line: IQuantityLine) => (byValue ? lineValue(line.planned, line.unitPrice) : line.planned);
  const total = counted.reduce((sum, line) => sum + weightOf(line), 0);
  if (total === 0) {
    return null;
  }
  const done = counted.reduce((sum, line) => sum + weightOf(line) * Math.min(line.done / line.planned, 1), 0);
  return Math.round((done / total) * 100);
}

/**
 * The last day a quantity may be recorded for: tomorrow, on the site's clock —
 * a night shift writes its morning; nothing further ahead is a measurement.
 */
export function latestEntryDay(now: Date, timeZone = 'Africa/Tunis'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(now.getTime() + 24 * 3600 * 1000));
}
