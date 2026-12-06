import type { IMyWorksite, IWorksiteCosts, IWorksiteFigures } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';

/** By account: what one account read is never shown to the next. */
export const worksiteKeys = {
  list: (accountId: string) => ['worksites', 'list', accountId] as const,
  one: (accountId: string, id: string) => ['worksites', 'one', accountId, id] as const,
  costs: (accountId: string, id: string) => ['worksites', 'costs', accountId, id] as const,
  figures: (accountId: string, id: string) => ['worksites', 'figures', accountId, id] as const,
};

/** The worksites under way or upcoming the person works on, their figures from the planning. */
export async function fetchWorksites(): Promise<IMyWorksite[]> {
  return (await apiClient.get<IMyWorksite[]>('/my-worksites')).data;
}

export async function fetchWorksite(id: string): Promise<IMyWorksite> {
  return (await apiClient.get<IMyWorksite>(`/my-worksites/${encodeURIComponent(id)}`)).data;
}

/** Budget against what was spent: asked only with `budget:read` on that worksite. */
export async function fetchWorksiteCosts(id: string): Promise<IWorksiteCosts> {
  return (await apiClient.get<IWorksiteCosts>(`/worksites/${encodeURIComponent(id)}/costs`)).data;
}

/**
 * The worksite's quantities, without any amount (docs/20): `worksite:read`;
 * the plan's block only with `plan:read`, the materials' only with
 * `material:read` — absent otherwise.
 */
export async function fetchWorksiteFigures(id: string): Promise<IWorksiteFigures> {
  return (await apiClient.get<IWorksiteFigures>(`/worksites/${encodeURIComponent(id)}/figures`)).data;
}
