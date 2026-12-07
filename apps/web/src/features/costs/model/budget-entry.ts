import { CostPost, type ITaskFinance } from '@chantia/shared';

/** The five posts, in the contract's order. */
export const COST_POSTS_IN_ORDER: readonly CostPost[] = Object.values(CostPost);

/**
 * The most a post's budget takes, in millimes — the API's `TASK_BUDGET_MAX`
 * (cost-report.dto.ts), a billion dinars. Past it the API answers a bare 400;
 * the field says it first, in its own words.
 */
export const TASK_BUDGET_MAX = 1_000_000_000_000;

/** What a budget field holds: millimes, nothing (null), not an amount, or one past `TASK_BUDGET_MAX`. */
export function readBudgetAmount(input: string): number | null | 'notAnAmount' | 'tooLarge' {
  const text = input.trim();
  if (text === '') {
    return null;
  }
  const match = /^(\d+)(?:[.,](\d{1,3}))?$/.exec(text);
  if (!match) {
    return 'notAnAmount';
  }
  const [, whole = '', decimals = ''] = match;
  const millimes = Number(whole) * 1000 + Number(decimals.padEnd(3, '0'));
  return Number.isSafeInteger(millimes) && millimes <= TASK_BUDGET_MAX ? millimes : 'tooLarge';
}

/**
 * An amount typed in a budget field, in whole millimes — or null for an empty
 * field (no budget for that post), or `undefined` when it is not an amount or
 * passes `TASK_BUDGET_MAX`. As written in Tunisia: « 12 500 » is not read (no
 * thousands separator), « 12500,5 » is 12 500 DT 500.
 */
export function parseBudgetAmount(input: string): number | null | undefined {
  const read = readBudgetAmount(input);
  return typeof read === 'string' ? undefined : read;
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

/**
 * How deep a line sits in the plan, for its indent. Stops at 10: the plan has
 * no cycle (the API refuses one), but a parent missing from the lines read —
 * or one ever made a loop — must not hang the screen; past 10 levels the
 * indent would leave no room for the label anyway.
 */
export function depthOf(lines: readonly ITaskFinance[], line: ITaskFinance): number {
  let depth = 0;
  let parent = line.parentId;
  while (parent !== null && depth < 10) {
    depth += 1;
    parent = lines.find((other) => other.taskId === parent)?.parentId ?? null;
  }
  return depth;
}

