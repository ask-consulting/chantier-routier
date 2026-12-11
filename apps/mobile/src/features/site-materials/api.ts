import type { ITaskMaterial } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { plannedMaterial, type PlannedMaterial } from './model';

/** The worksite's planned materials, reduced as they arrive: no price goes further than this function — not even to the cache. */
export async function fetchSiteMaterials(worksiteId: string): Promise<PlannedMaterial[]> {
  return (await apiClient.get<ITaskMaterial[]>(`/worksites/${encodeURIComponent(worksiteId)}/task-materials`)).data.map(plannedMaterial);
}
