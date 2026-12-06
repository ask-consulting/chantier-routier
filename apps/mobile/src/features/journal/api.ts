import type { IStoredFile } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';
import type { ICreateJournalEntry, IJournalEntry } from './model/contract';

const site = (worksiteId: string) => `/worksites/${encodeURIComponent(worksiteId)}`;

/** A photo of a note, sent to the worksite before the note that points at it — EXIF and GPS taken off by the API. */
export async function uploadJournalPhoto(worksiteId: string, photo: PreparedPhoto, signal?: AbortSignal): Promise<string> {
  const form = new FormData();
  // The kind first: the API reads it before the file.
  form.append('kind', 'journal_photo');
  form.append('file', { uri: photo.uri, name: photo.name, type: 'image/jpeg' } as unknown as Blob);
  return (await apiClient.post<IStoredFile>(`${site(worksiteId)}/files`, form, { signal })).data.id;
}

/** Taken once per `clientId`: sent again after a lost answer, the same note comes back (200). */
export async function recordJournalEntry(worksiteId: string, date: string, entry: ICreateJournalEntry, signal?: AbortSignal): Promise<IJournalEntry> {
  return (await apiClient.post<IJournalEntry>(`${site(worksiteId)}/journal/${encodeURIComponent(date)}/entries`, entry, { signal })).data;
}
