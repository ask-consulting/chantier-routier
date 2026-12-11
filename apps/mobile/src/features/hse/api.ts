import type { ICreateHseEvent, ICreateSafetyTalk, IHseEvent, ISafetyTalk } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';

const eventsPath = (worksiteId: string) => `/worksites/${encodeURIComponent(worksiteId)}/hse-events`;

/** Under `hse:read`, every report; with `hse:report` alone, the caller's own, as the API cuts them. Never kept on the phone. */
export async function fetchHseEvents(worksiteId: string, signal?: AbortSignal): Promise<IHseEvent[]> {
  return (await apiClient.get<IHseEvent[]>(eventsPath(worksiteId), { signal })).data;
}

/** Under `hse:report`. Sent again with the same `requestId` — an answer lost on the way — the same report comes back. */
export async function reportHseEvent(worksiteId: string, report: ICreateHseEvent, signal?: AbortSignal): Promise<IHseEvent> {
  return (await apiClient.post<IHseEvent>(eventsPath(worksiteId), report, { signal })).data;
}

/** Under `hse:report`. Nothing is written to the roll call; the same `requestId` again gives the same talk. */
export async function recordSafetyTalk(worksiteId: string, talk: ICreateSafetyTalk, signal?: AbortSignal): Promise<ISafetyTalk> {
  return (await apiClient.post<ISafetyTalk>(`/worksites/${encodeURIComponent(worksiteId)}/safety-talks`, talk, { signal })).data;
}
