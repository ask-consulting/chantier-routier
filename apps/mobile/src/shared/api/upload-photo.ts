import type { FileKind, IStoredFile } from '@chantia/shared';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';
import { apiClient } from './http-client';

/**
 * A prepared photo, sent to its worksite under its kind — before the record
 * that points at it. The kind is one the API knows (`FileKind`), never a
 * free string; the kind first: the API reads it before the file.
 */
export async function uploadWorksitePhoto(worksiteId: string, kind: FileKind, photo: PreparedPhoto, signal?: AbortSignal): Promise<string> {
  const form = new FormData();
  form.append('kind', kind);
  form.append('file', { uri: photo.uri, name: photo.name, type: 'image/jpeg' } as unknown as Blob);
  return (await apiClient.post<IStoredFile>(`/worksites/${encodeURIComponent(worksiteId)}/files`, form, { signal })).data.id;
}
