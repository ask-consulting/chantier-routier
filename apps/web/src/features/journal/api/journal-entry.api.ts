import type { ICreateJournalEntry, IJournalEntry, IStoredFile, IWithdrawJournalEntry } from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

/** A photo of a note, sent to the worksite before the note that points at it — EXIF and GPS taken off by the API. */
export async function uploadJournalPhoto(worksiteId: string, file: File, signal?: AbortSignal): Promise<string> {
  const form = new FormData();
  // The kind first: the API reads it before the file.
  form.append('kind', 'journal_photo');
  form.append('file', file, file.name);
  return (await apiFetch<IStoredFile>(`/worksites/${encodeURIComponent(worksiteId)}/files`, { method: 'POST', data: form, signal })).id;
}

/** Takes a note on a day's page — or, under a key already sent, gives back the note taken (docs/19, rule 1). */
export function recordJournalEntry(worksiteId: string, date: string, body: ICreateJournalEntry, signal?: AbortSignal): Promise<IJournalEntry> {
  return apiFetch<IJournalEntry>(`/worksites/${encodeURIComponent(worksiteId)}/journal/${encodeURIComponent(date)}/entries`, { method: 'POST', data: body, signal });
}

/** Withdrawn with its reason, before the day is closed: it stays on the page, struck through. Never deleted nor edited. */
export function withdrawJournalEntry(id: string, body: IWithdrawJournalEntry): Promise<IJournalEntry> {
  return apiFetch<IJournalEntry>(`/journal-entries/${encodeURIComponent(id)}/withdraw`, { method: 'POST', data: body });
}
