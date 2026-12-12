import { FigureAlertKind, FinanceAlertKind } from '../enums/cost.enums';
import type { IWorksiteFinanceSummary } from '../interfaces/cost-report.interface';

/**
 * How the figures of several worksites are put together on a screen (docs/20):
 * the same order and the same totals on the web and on the phone.
 */

/** The part of a budget spent, in whole percent; none without a budget. */
export function spentShare(actual: number, budget: number | null): number | null {
  return budget === null || budget <= 0 ? null : Math.round((actual / budget) * 100);
}

/**
 * A column's total over the worksites listed — never a missing value counted
 * as 0: a worksite without a budget would lower the total budget, one without
 * a schedule of items would read as a margin of 0. `counted` says how many it
 * holds, so the screen says « on N worksites of M » when it is not all of them;
 * `sum` is null when none has one.
 */
export function partialTotal(values: readonly (number | null)[]): { sum: number | null; counted: number; of: number } {
  const known = values.filter((value): value is number => value !== null);
  return { sum: known.length === 0 ? null : known.reduce((sum, value) => sum + value, 0), counted: known.length, of: values.length };
}

const RISK_RANK = { [FinanceAlertKind.OVERRUN]: 0, [FinanceAlertKind.DRIFT]: 1, [FigureAlertKind.LATE]: 2 } as const;

/**
 * The most at risk first: an overrun, then a drift, then a delay, then the
 * rest — the most alerts first among equals, then by name. Any row with those
 * three fields, so that a screen may hold only what it shows.
 */
export function byRisk<T extends Pick<IWorksiteFinanceSummary, 'risk' | 'alertCount' | 'name'>>(rows: readonly T[]): T[] {
  const rank = (row: T) => (row.risk === null ? 3 : RISK_RANK[row.risk]);
  return [...rows].sort((a, b) => rank(a) - rank(b) || b.alertCount - a.alertCount || a.name.localeCompare(b.name));
}
