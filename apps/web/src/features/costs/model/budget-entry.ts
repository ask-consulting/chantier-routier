import { CostPost, type ITaskFinance } from '@chantia/shared';

/** The five posts, in the contract's order. */
export const COST_POSTS_IN_ORDER: readonly CostPost[] = Object.values(CostPost);

/**
 * An amount typed in a budget field, in whole millimes — or null for an empty
 * field (no budget for that post), or `undefined` when it is not an amount.
 * As written in Tunisia: « 12 500 » is not read (no thousands separator),
 * « 12500,5 » is 12 500 DT 500. The bound is the API's: past it, it says so.
 */
export function parseBudgetAmount(input: string): number | null | undefined {
  const text = input.trim();
  if (text === '') {
    return null;
  }
  const match = /^(\d+)(?:[.,](\d{1,3}))?$/.exec(text);
  if (!match) {
    return undefined;
  }
  const [, whole = '', decimals = ''] = match;
  const millimes = Number(whole) * 1000 + Number(decimals.padEnd(3, '0'));
  return Number.isSafeInteger(millimes) ? millimes : undefined;
}

/** Millimes as a budget field shows them: « 12500,5 », or empty for none. */
export function budgetField(millimes: number | null): string {
  if (millimes === null) {
    return '';
  }
  const whole = Math.floor(millimes / 1000);
  const rest = millimes % 1000;
  return rest === 0 ? String(whole) : `${whole},${String(rest).padStart(3, '0').replace(/0+$/, '')}`;
}

/** A line that has none under it: only there is a budget entered (a parent is the sum of its children). */
export const isLowest = (lines: readonly ITaskFinance[], line: ITaskFinance) => line.taskId !== null && !lines.some((other) => other.parentId === line.taskId);

/** How deep a line sits in the plan, for its indent. */
export function depthOf(lines: readonly ITaskFinance[], line: ITaskFinance): number {
  let depth = 0;
  let parent = line.parentId;
  while (parent !== null && depth < 10) {
    depth += 1;
    parent = lines.find((other) => other.taskId === parent)?.parentId ?? null;
  }
  return depth;
}

