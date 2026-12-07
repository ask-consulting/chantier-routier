import { FigureAlertKind, FinanceAlertKind, type IFigureAlert, type IFinanceAlert, type IMaterialFigure, type IWorksiteFinanceSummary } from '@chantia/shared';

/** The part of a budget spent, in whole percent; none without a budget. */
export function spentShare(actual: number, budget: number | null): number | null {
  return budget === null || budget <= 0 ? null : Math.round((actual / budget) * 100);
}

const FINANCE_RANK: Record<FinanceAlertKind, number> = { [FinanceAlertKind.OVERRUN]: 0, [FinanceAlertKind.DRIFT]: 1, [FinanceAlertKind.OVERRUN_WARNING]: 2 };
/** The whole before a post before a task. */
const scopeRank = (alert: IFinanceAlert) => (alert.taskId !== null ? 2 : alert.post !== null ? 1 : 0);
const FIGURE_RANK: Record<FigureAlertKind, number> = { [FigureAlertKind.LATE]: 0, [FigureAlertKind.CONTROL_MISSING]: 1, [FigureAlertKind.CONTROL_REFUSED]: 1, [FigureAlertKind.OVERCONSUMPTION]: 2 };

/** The gravest first: an overrun before a drift before a warning; the worksite before a post before a task. */
export function byGravity(alerts: readonly IFinanceAlert[]): IFinanceAlert[] {
  return [...alerts].sort((a, b) => FINANCE_RANK[a.kind] - FINANCE_RANK[b.kind] || scopeRank(a) - scopeRank(b));
}

export function figuresByGravity(alerts: readonly IFigureAlert[]): IFigureAlert[] {
  return [...alerts].sort((a, b) => FIGURE_RANK[a.kind] - FIGURE_RANK[b.kind]);
}

/** What was not entered, without money: shown to whoever reads the worksite, each leading where to complete it. */
export const FIGURE_GAP_LINKS = {
  unvalidatedDays: '/team',
  unassignedDays: '/team',
  unassignedExpenses: '/expenses',
} as const;

/** What was not entered and leaves an amount short: shown with the money only. */
export const FINANCE_GAP_LINKS = {
  unratedDays: '/team',
  unpricedAssignments: '/equipment',
} as const;

/** A material's name: the organization's own label, or the catalog's in the reader's language — never blank. */
export function materialName(material: Pick<IMaterialFigure, 'label' | 'labels'>, locale: string): string {
  return material.label ?? material.labels[locale] ?? material.labels.fr ?? Object.values(material.labels)[0] ?? '';
}

const RISK_RANK = { [FinanceAlertKind.OVERRUN]: 0, [FinanceAlertKind.DRIFT]: 1, [FigureAlertKind.LATE]: 2 } as const;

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

/** The most at risk first (docs/20): an overrun, then a drift, then a delay, then the rest — the most alerts first among equals, then by name. */
export function byRisk(rows: readonly IWorksiteFinanceSummary[]): IWorksiteFinanceSummary[] {
  const rank = (row: IWorksiteFinanceSummary) => (row.risk === null ? 3 : RISK_RANK[row.risk]);
  return [...rows].sort((a, b) => rank(a) - rank(b) || b.alertCount - a.alertCount || a.name.localeCompare(b.name));
}
