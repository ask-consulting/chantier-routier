import type { IExpense } from '@chantia/shared';

/** The latest paid first; the same day, the latest entered first. */
export function byLatest(expenses: readonly IExpense[]): IExpense[] {
  return [...expenses].sort((a, b) => b.spentOn.localeCompare(a.spentOn) || b.createdAt.localeCompare(a.createdAt));
}
