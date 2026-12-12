import { HSE_LIMITS, type ICancelHseEvent, type ICloseHseEvent, type ICorrectHseEvent, type ICreateHseAction, type ICreateHseEvent, type ICreateSafetyTalk, type IHseEvent, type IHseEventCreated, type IHseOwner, type IHsePhotoLink, type IHseTeamMember, type ISafetyTalkCreated, type ISafetyTalkPage } from '@chantia/shared';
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
export function createHseEvent(worksiteId: string, body: ICreateHseEvent): Promise<IHseEventCreated> {
  return apiFetch<IHseEventCreated>(eventsPath(worksiteId), { method: 'POST', data: body });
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

/**
 * `hse:read` only: a link that reads one of the report's photos for a few
 * minutes. Asked for on the click, never kept (`no-store`); unknown, of another
 * report, or of a report anonymised since — the same 404.
 */
export function fetchHsePhotoLink(worksiteId: string, eventId: string, fileId: string): Promise<IHsePhotoLink> {
  return apiFetch<IHsePhotoLink>(`${eventPath(worksiteId, eventId)}/photos/${encodeURIComponent(fileId)}`);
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

/** Whom an accident may name (`IHseTeamMember`), under `hse:report` alone — never the roll call. `date` only bounds the asking. */
export function fetchHseTeam(worksiteId: string, date: string): Promise<IHseTeamMember[]> {
  return apiFetch<IHseTeamMember[]>(`${eventsPath(worksiteId)}/team?date=${encodeURIComponent(date)}`);
}

const talksPath = (worksiteId: string) => `/worksites/${encodeURIComponent(worksiteId)}/safety-talks`;

/** A page of the worksite's talks, newest first: all of them under `hse:read`, the caller's own under `hse:report` alone. `cursor`: the page before's, opaque. */
export function fetchSafetyTalks(worksiteId: string, cursor: string | null): Promise<ISafetyTalkPage> {
  const query = new URLSearchParams({ limit: String(HSE_LIMITS.talkPageDefault) });
  if (cursor !== null) {
    query.set('cursor', cursor);
  }
  return apiFetch<ISafetyTalkPage>(`${talksPath(worksiteId)}?${query.toString()}`);
}

/** `hse:report`: the same `requestId` sent again gives back the talk kept, `replayed` — never a second one. */
export function createSafetyTalk(worksiteId: string, body: ICreateSafetyTalk): Promise<ISafetyTalkCreated> {
  return apiFetch<ISafetyTalkCreated>(talksPath(worksiteId), { method: 'POST', data: body });
}
