import type { IControlCheck, ICreateControlCheck, IStoredFile } from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

/** A photo of a check, sent to the worksite before the check that points at it — EXIF and GPS taken off by the API. */
export async function uploadControlPhoto(worksiteId: string, file: File, signal?: AbortSignal): Promise<string> {
  const form = new FormData();
  // The kind first: the API reads it before the file.
  form.append('kind', 'control_photo');
  form.append('file', file, file.name);
  return (await apiFetch<IStoredFile>(`/worksites/${encodeURIComponent(worksiteId)}/files`, { method: 'POST', data: form, signal })).id;
}

/** A check of a control line — or, under a key already sent, the check recorded then. */
export function recordControlCheck(taskId: string, body: ICreateControlCheck, signal?: AbortSignal): Promise<IControlCheck> {
  return apiFetch<IControlCheck>(`/worksite-tasks/${encodeURIComponent(taskId)}/control-checks`, { method: 'POST', data: body, signal });
}

/** A line's checks, newest first, each photo with a short-lived link. */
export function fetchControlChecks(taskId: string): Promise<IControlCheck[]> {
  return apiFetch<IControlCheck[]>(`/worksite-tasks/${encodeURIComponent(taskId)}/control-checks`);
}
