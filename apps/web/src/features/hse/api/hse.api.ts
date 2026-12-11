import type { ICancelHseEvent, ICorrectHseEvent, ICreateHseEvent, IHseEvent } from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

/**
 * PROVISIONAL routes (docs/36 §6): the back names them in its first HSE PR.
 * The reports of a worksite — under `hse:read`, all of them; with `hse:report`
 * alone, the caller's own. Never kept in the browser's storage.
 */
const eventsPath = (worksiteId: string) => `/worksites/${encodeURIComponent(worksiteId)}/hse-events`;

export function fetchHseEvents(worksiteId: string): Promise<IHseEvent[]> {
  return apiFetch<IHseEvent[]>(eventsPath(worksiteId));
}

/** `hse:report` on this worksite. The same `requestId` sent again gives the same report, never a second one. */
export function createHseEvent(worksiteId: string, body: ICreateHseEvent): Promise<IHseEvent> {
  return apiFetch<IHseEvent>(eventsPath(worksiteId), { method: 'POST', data: body });
}

const eventPath = (worksiteId: string, eventId: string) => `${eventsPath(worksiteId)}/${encodeURIComponent(eventId)}`;

/** `hse:manage`: the whole report again, with why and the `updatedAt` read. */
export function correctHseEvent(worksiteId: string, eventId: string, body: ICorrectHseEvent): Promise<IHseEvent> {
  return apiFetch<IHseEvent>(eventPath(worksiteId, eventId), { method: 'PUT', data: body });
}

/** `hse:manage`: never deleted — cancelled, with why, and kept. */
export function cancelHseEvent(worksiteId: string, eventId: string, body: ICancelHseEvent): Promise<IHseEvent> {
  return apiFetch<IHseEvent>(`${eventPath(worksiteId, eventId)}/cancel`, { method: 'POST', data: body });
}
