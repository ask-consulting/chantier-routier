import { FigureAlertKind, FinanceAlertKind, IPlanFigures, IWorksiteFinances, IWorksiteFinanceSummary } from '@chantia/shared';

/**
 * A worksite's line on the direction view (docs/20 §4), from the same
 * finances and plan figures its own dashboard shows. `alertCount` counts the
 * money alerts and the plan's (late, controls) — not the materials', read
 * under `purchase:read`. `risk`: an overrun anywhere, then a drift, then a
 * task late.
 */
export function financeSummary(worksite: { id: string; code: string; name: string }, finances: IWorksiteFinances, plan: IPlanFigures): IWorksiteFinanceSummary {
  const has = (kind: FinanceAlertKind) => finances.alerts.some((alert) => alert.kind === kind);
  const late = plan.alerts.some((alert) => alert.kind === FigureAlertKind.LATE);
  return {
    worksiteId: worksite.id,
    code: worksite.code,
    name: worksite.name,
    budget: finances.budget,
    costToDate: finances.costToDate,
    progress: plan.progress,
    expectedMargin: finances.expectedMargin,
    plannedEnd: plan.plannedEnd,
    forecastEnd: plan.forecastEnd,
    alertCount: finances.alerts.length + plan.alerts.length,
    risk: has(FinanceAlertKind.OVERRUN) ? FinanceAlertKind.OVERRUN : has(FinanceAlertKind.DRIFT) ? FinanceAlertKind.DRIFT : late ? FigureAlertKind.LATE : null,
  };
}
