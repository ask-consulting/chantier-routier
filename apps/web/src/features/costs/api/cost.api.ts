import { apiFetch } from '@/shared/api/http-client';
import type { IWorksiteCostSummary, IWorksiteProgressSummary } from '../model/contract';

/** PROVISIONAL routes (docs/20): the back names them in the contract. */

/** The physical read — no amount, for whoever reads the worksite. */
export function fetchProgressSummary(worksiteId: string): Promise<IWorksiteProgressSummary> {
  return apiFetch<IWorksiteProgressSummary>(`/worksites/${encodeURIComponent(worksiteId)}/progress-summary`);
}

/** The money read — `budget:read` on the worksite; asked only by one who has it. */
export function fetchCostSummary(worksiteId: string): Promise<IWorksiteCostSummary> {
  return apiFetch<IWorksiteCostSummary>(`/worksites/${encodeURIComponent(worksiteId)}/cost-summary`);
}
