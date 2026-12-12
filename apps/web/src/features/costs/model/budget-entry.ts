import { CostPost, type ITaskFinance } from '@chantia/shared';

/** The five posts, in the contract's order. */
export const COST_POSTS_IN_ORDER: readonly CostPost[] = Object.values(CostPost);

/**
 * The most a post's budget takes, in millimes — the API's `TASK_BUDGET_MAX`
 * (cost-report.dto.ts), a billion dinars. Past it the API answers a bare 400;
 * the field says it first, in its own words.
 */
export const TASK_BUDGET_MAX = 1_000_000_000_000;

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

