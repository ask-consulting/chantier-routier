import type { ICreateHseEvent, IHseEvent } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';

/** Under `hse:report`. Sent again with the same `requestId` — an answer lost on the way — the same report comes back. */
export async function reportHseEvent(worksiteId: string, report: ICreateHseEvent, signal?: AbortSignal): Promise<IHseEvent> {
  return (await apiClient.post<IHseEvent>(`/worksites/${encodeURIComponent(worksiteId)}/hse-events`, report, { signal })).data;
}
