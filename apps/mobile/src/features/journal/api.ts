import { type ICreateJournalEntry, type IJournalDay, type IJournalEntry, type IJournalWeatherUpdate, type IWithdrawJournalEntry, type IWorksitePlan } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { uploadWorksitePhoto } from '@/shared/api/upload-photo';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';

const site = (worksiteId: string) => `/worksites/${encodeURIComponent(worksiteId)}`;

/** A photo of a note, sent to the worksite before the note that points at it — EXIF and GPS taken off by the API. */
export async function uploadJournalPhoto(worksiteId: string, photo: PreparedPhoto, signal?: AbortSignal): Promise<string> {
  return uploadWorksitePhoto(worksiteId, 'journal_photo', photo, signal);
}

/** Taken once per `clientId`: sent again after a lost answer, the same note comes back (200). */
export async function recordJournalEntry(worksiteId: string, date: string, entry: ICreateJournalEntry, signal?: AbortSignal): Promise<IJournalEntry> {
  return (await apiClient.post<IJournalEntry>(`${site(worksiteId)}/journal/${encodeURIComponent(date)}/entries`, entry, { signal })).data;
}

/** A day's page: an empty day is an empty page, never a 404; a day to come is a 400. */
export async function fetchJournalDay(worksiteId: string, date: string): Promise<IJournalDay> {
  return (await apiClient.get<IJournalDay>(`${site(worksiteId)}/journal/${encodeURIComponent(date)}`)).data;
}

/** The worksite's plan — labels, dates, progress; no amount — for a note to name its task. */
export async function fetchPlan(worksiteId: string): Promise<IWorksitePlan> {
  return (await apiClient.get<IWorksitePlan>(`${site(worksiteId)}/plan`)).data;
}

/** The day's weather, against the version read with the page: changed meanwhile, 409 `weatherChanged`. Online only. */
export async function putJournalWeather(worksiteId: string, date: string, weather: IJournalWeatherUpdate): Promise<IJournalDay> {
  return (await apiClient.put<IJournalDay>(`${site(worksiteId)}/journal/${encodeURIComponent(date)}/weather`, weather)).data;
}

/** A note withdrawn, with its reason: never deleted, still shown, struck out. Online only. */
export async function withdrawJournalEntry(entryId: string, body: IWithdrawJournalEntry): Promise<IJournalEntry> {
  return (await apiClient.post<IJournalEntry>(`/journal-entries/${encodeURIComponent(entryId)}/withdraw`, body)).data;
}
