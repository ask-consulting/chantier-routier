import type { IWorksiteCosts } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { siteCosts, type SiteCosts } from './model';

/** Under `worksite:read` and `budget:read` on the worksite. Reduced as it arrives: nothing else reaches the cache. */
export async function fetchSiteCosts(worksiteId: string, signal?: AbortSignal): Promise<SiteCosts> {
  return siteCosts((await apiClient.get<IWorksiteCosts>(`/worksites/${encodeURIComponent(worksiteId)}/costs`, { signal })).data);
}
