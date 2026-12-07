import { ApiError, type IMaterialCategory, type IMaterialConsumption, type IOwnMaterial, type IRecordConsumption, type ITaskMaterial } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { choicesOf, type MaterialChoice } from './model/consumption';

/** By account: what one account read is never shown to the next. */
export const consumptionKeys = {
  choices: (accountId: string, worksiteId: string, taskId: string) => ['consumptions', accountId, 'choices', worksiteId, taskId] as const,
};

/** Without `material:read`, the catalog is not offered: only what the task plans. */
const orNone = async <T>(read: Promise<{ data: T[] }>): Promise<T[]> => {
  try {
    return (await read).data;
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      return [];
    }
    throw error;
  }
};

/**
 * The materials the entry offers for a task: those it plans first, with their
 * quantity, then the catalog's and the organization's own. Prices are dropped
 * on arrival by `choicesOf`, never kept nor shown.
 */
export async function fetchChoices(worksiteId: string, taskId: string): Promise<MaterialChoice[]> {
  const [needs, catalog, own] = await Promise.all([
    apiClient.get<ITaskMaterial[]>(`/worksites/${encodeURIComponent(worksiteId)}/task-materials`).then((answer) => answer.data),
    orNone(apiClient.get<IMaterialCategory[]>('/material-catalog')),
    orNone(apiClient.get<IOwnMaterial[]>('/materials')),
  ]);
  return choicesOf(taskId, needs, catalog, own);
}

/** Recorded under its `clientId`: 201 the first time, 200 when sent again — both done. */
export async function recordConsumption(worksiteId: string, body: IRecordConsumption, signal?: AbortSignal): Promise<IMaterialConsumption> {
  return (await apiClient.post<IMaterialConsumption>(`/worksites/${encodeURIComponent(worksiteId)}/material-consumptions`, body, { signal })).data;
}
