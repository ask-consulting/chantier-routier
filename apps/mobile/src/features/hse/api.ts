import type { ICancelHseEvent, ICloseHseEvent, ICorrectHseEvent, ICreateHseAction, ICreateHseEvent, ICreateSafetyTalk, IHseEvent, IHseEventCreated, IHseOwner, IHsePhotoLink, IHseTeamMember, ISafetyTalk, ISafetyTalkPage, ISafetyTalkSheetLink, IWithdrawHseAction } from '@chantia/shared';
import { apiClient, type underThisSession } from '@/shared/api/http-client';
import { saidApart } from '@/shared/lib/same-names';

const eventsPath = (worksiteId: string) => `/worksites/${encodeURIComponent(worksiteId)}/hse-events`;

/**
 * Who may be named hurt in a report of that day (docs/36 §5.8): under
 * `hse:report`, the workers assigned to the worksite — by name, nothing
 * else. Taken field by field as it arrives: whatever else the answer held
 * goes no further.
 */
export async function fetchReportTeam(worksiteId: string, date: string, signal?: AbortSignal): Promise<IHseTeamMember[]> {
  const { data } = await apiClient.get<IHseTeamMember[]>(`${eventsPath(worksiteId)}/team`, { params: { date }, signal });
  return data.map(({ workerId, name, ...more }) => ({ workerId, name, ...saidApart(more) }));
}

/** Under `hse:read`, every report; with `hse:report` alone, the caller's own, as the API cuts them. Never kept on the phone. */
export async function fetchHseEvents(worksiteId: string, signal?: AbortSignal): Promise<IHseEvent[]> {
  return (await apiClient.get<IHseEvent[]>(eventsPath(worksiteId), { signal })).data;
}

/** Under `hse:read`: a link that reads one photo for a few minutes. Asked when the photo is opened, kept nowhere. */
export async function fetchHsePhotoLink(worksiteId: string, eventId: string, fileId: string): Promise<IHsePhotoLink> {
  return (await apiClient.get<IHsePhotoLink>(`${eventsPath(worksiteId)}/${encodeURIComponent(eventId)}/photos/${encodeURIComponent(fileId)}`)).data;
}

/** Under `hse:report`. Sent again with the same `requestId` — an answer lost on the way — the same report comes back, `replayed: true`. */
export async function reportHseEvent(worksiteId: string, report: ICreateHseEvent, signal?: AbortSignal): Promise<IHseEventCreated> {
  return (await apiClient.post<IHseEventCreated>(eventsPath(worksiteId), report, { signal })).data;
}

/** Under `hse:report`. Nothing is written to the roll call; the same `requestId` again gives the same talk. */
export async function recordSafetyTalk(worksiteId: string, talk: ICreateSafetyTalk, signal?: AbortSignal): Promise<ISafetyTalk> {
  return (await apiClient.post<ISafetyTalk>(`/worksites/${encodeURIComponent(worksiteId)}/safety-talks`, talk, { signal })).data;
}

/** A page of the worksite's talks, newest first: all under `hse:read`, the caller's own under `hse:report`. Never kept on the phone. */
export async function fetchSafetyTalks(worksiteId: string, cursor: string | null, signal?: AbortSignal): Promise<ISafetyTalkPage> {
  const params = cursor === null ? {} : { cursor };
  return (await apiClient.get<ISafetyTalkPage>(`/worksites/${encodeURIComponent(worksiteId)}/safety-talks`, { params, signal })).data;
}

/** Under `hse:read`: a link that reads the photo of a talk's signed sheet for a few minutes, as a report's photo. */
export async function fetchTalkSheetLink(worksiteId: string, talkId: string): Promise<ISafetyTalkSheetLink> {
  return (await apiClient.get<ISafetyTalkSheetLink>(`/worksites/${encodeURIComponent(worksiteId)}/safety-talks/${encodeURIComponent(talkId)}/sheet`)).data;
}

/** Under `hse:manage`: a report is never deleted — cancelled, with why, and kept. Online only: nothing waits on the phone. */
export async function cancelHseEvent(worksiteId: string, eventId: string, body: ICancelHseEvent): Promise<void> {
  await apiClient.post(`${eventsPath(worksiteId)}/${encodeURIComponent(eventId)}/cancel`, body);
}

/** Under `hse:manage`: the whole report again, with why; what it said before stays readable. Online only. */
export async function correctHseEvent(worksiteId: string, eventId: string, body: ICorrectHseEvent): Promise<void> {
  await apiClient.put(`${eventsPath(worksiteId)}/${encodeURIComponent(eventId)}`, body);
}

/** Under `hse:manage`: who may take an action on this worksite, by name. The id only says whom was chosen: never shown, never kept. */
export async function fetchHseOwners(worksiteId: string, signal?: AbortSignal): Promise<IHseOwner[]> {
  return (await apiClient.get<IHseOwner[]>(`${eventsPath(worksiteId)}/owners`, { signal })).data.map(({ id, label }) => ({ id, label }));
}

/** Under `hse:manage`. Sent again with the same `requestId`, the same action — never a second one. Online only, as the three below.
 * `session`: the one the person pressed under — the report may be read again in between. */
export async function addHseAction(worksiteId: string, eventId: string, body: ICreateHseAction, session: ReturnType<typeof underThisSession>): Promise<void> {
  await apiClient.post(`${eventsPath(worksiteId)}/${encodeURIComponent(eventId)}/actions`, body, session);
}

const actionPath = (worksiteId: string, eventId: string, actionId: string) => `${eventsPath(worksiteId)}/${encodeURIComponent(eventId)}/actions/${encodeURIComponent(actionId)}`;

/** Under `hse:manage`: nothing takes it back. */
export async function markHseActionDone(worksiteId: string, eventId: string, actionId: string): Promise<void> {
  await apiClient.post(`${actionPath(worksiteId, eventId, actionId)}/done`);
}

/** Under `hse:manage`: decided by mistake — kept, readable, with why. */
export async function withdrawHseAction(worksiteId: string, eventId: string, actionId: string, body: IWithdrawHseAction): Promise<void> {
  await apiClient.post(`${actionPath(worksiteId, eventId, actionId)}/withdraw`, body);
}

/** Under `hse:manage`: an accident nothing more is expected of, with why. */
export async function closeHseEvent(worksiteId: string, eventId: string, body: ICloseHseEvent): Promise<void> {
  await apiClient.post(`${eventsPath(worksiteId)}/${encodeURIComponent(eventId)}/close`, body);
}
