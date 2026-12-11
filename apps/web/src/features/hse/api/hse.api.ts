import type { ICancelHseEvent, ICloseHseEvent, ICorrectHseEvent, ICreateHseAction, ICreateHseEvent, IHseEvent, IHseEventCreated, IHseOwner } from '@chantia/shared';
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

/** `hse:manage`: an action decided after the report; the report read again comes back — `replayed` when the same `requestId` was already taken. */
export function addHseAction(worksiteId: string, eventId: string, body: ICreateHseAction): Promise<IHseEventCreated> {
  return apiFetch<IHseEventCreated>(`${eventPath(worksiteId, eventId)}/actions`, { method: 'POST', data: body });
}

/** `hse:manage`: an action done — once; done already, 409 `actionAlreadyDone`. */
export function markHseActionDone(worksiteId: string, eventId: string, actionId: string): Promise<IHseEvent> {
  return apiFetch<IHseEvent>(`${eventPath(worksiteId, eventId)}/actions/${encodeURIComponent(actionId)}/done`, { method: 'POST' });
}

/** `hse:manage`: an accident with no action, closed with why. */
export function closeHseEvent(worksiteId: string, eventId: string, body: ICloseHseEvent): Promise<IHseEvent> {
  return apiFetch<IHseEvent>(`${eventPath(worksiteId, eventId)}/close`, { method: 'POST', data: body });
}

/** `hse:manage`: who may take an action on this worksite — a name, and an id only to name them. */
export function fetchHseOwners(worksiteId: string): Promise<IHseOwner[]> {
  return apiFetch<IHseOwner[]>(`${eventsPath(worksiteId)}/owners`);
}
