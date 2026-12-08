import type { ITaskBudgetUpdate, ITaskFinance, IWorksiteFigures, IWorksiteFinanceSummary, IWorksiteFinances } from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

/** The cost routes (docs/20, contract): two reads that never share a response. */

/** No amount, for whoever reads the worksite; `plan` and `materials` only with their rights. */
export function fetchFigures(worksiteId: string): Promise<IWorksiteFigures> {
  return apiFetch<IWorksiteFigures>(`/worksites/${encodeURIComponent(worksiteId)}/figures`);
}

/** `budget:read` on the worksite — asked only by one who holds it. */
export function fetchFinances(worksiteId: string): Promise<IWorksiteFinances> {
  return apiFetch<IWorksiteFinances>(`/worksites/${encodeURIComponent(worksiteId)}/finances`);
}

/** Budget against actual, task by task — `budget:read` too. */
export function fetchTaskFinances(worksiteId: string): Promise<ITaskFinance[]> {
  return apiFetch<ITaskFinance[]>(`/worksites/${encodeURIComponent(worksiteId)}/finances/tasks`);
}

/** A task's budget, by post, against the version read: changed since, 409 `budgetChanged`. `budget:manage`. */
export function putTaskBudget(taskId: string, body: ITaskBudgetUpdate): Promise<ITaskFinance> {
  return apiFetch<ITaskFinance>(`/worksite-tasks/${encodeURIComponent(taskId)}/budget`, { method: 'PUT', data: body });
}

/**
 * PROVISIONAL until the back's route: the worksites in progress where the
 * caller holds `budget:read`, and only those — none summed from elsewhere.
 * Empty for one who holds it nowhere.
 */
export function fetchDirection(): Promise<IWorksiteFinanceSummary[]> {
  return apiFetch<IWorksiteFinanceSummary[]>('/finances/worksites');
}
