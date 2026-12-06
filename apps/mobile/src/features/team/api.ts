import type { IWorkerAttendanceMonth } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';

/**
 * A worker's month on one worksite: the days the roll call kept and — for
 * whoever sees pay there — what they come to, computed by the API.
 */
export async function fetchWorkerMonth(worksiteId: string, workerId: string, month: string): Promise<IWorkerAttendanceMonth> {
  const path = `/worksites/${encodeURIComponent(worksiteId)}/workers/${encodeURIComponent(workerId)}/attendance`;
  return (await apiClient.get<IWorkerAttendanceMonth>(path, { params: { month } })).data;
}
