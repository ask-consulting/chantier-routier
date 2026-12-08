import type { IDaoImport } from '@chantia/shared';
import { apiClient, apiFetch } from '@/shared/api/http-client';

/**
 * A draft as the list shows it (docs/29): without what was read, and the
 * count of items once `ready`. Provisional: `IDaoImportSummary` comes with
 * the upload's PR in shared, and replaces this.
 */
export type DaoImportSummary = Omit<IDaoImport, 'proposal'> & { itemCount: number | null };

/** The drafts the caller may see: their own, never a 403. */
export const fetchDaoImports = () => apiFetch<DaoImportSummary[]>('/dao-imports');

/** One draft: 404 out of reach. */
export const fetchDaoImport = (id: string) => apiFetch<IDaoImport>(`/dao-imports/${encodeURIComponent(id)}`);

/**
 * The files sent as one draft, read in the background: 201 at once, the
 * draft `reading`. The sending's progress told, from 0 to 1 — sixty
 * megabytes take a while to reach the API.
 */
export async function uploadDaoImport(files: readonly File[], onProgress?: (share: number) => void): Promise<IDaoImport> {
  const form = new FormData();
  for (const file of files) {
    form.append('files', file, file.name);
  }
  const response = await apiClient.request<IDaoImport>({
    url: '/dao-imports',
    method: 'POST',
    data: form,
    onUploadProgress: (event) => {
      if (onProgress && event.total) {
        onProgress(Math.min(1, event.loaded / event.total));
      }
    },
  });
  return response.data;
}

/** « Relire »: a failed draft read again, from its first attempt. 409 otherwise. */
export const readDaoImportAgain = (id: string) => apiFetch<IDaoImport>(`/dao-imports/${encodeURIComponent(id)}/read`, { method: 'POST' });
