import type { IDaoImport, IDaoImportSummary, IDaoImportValidated, IPutDaoProposal, IValidateDaoImport } from '@chantia/shared';
import { apiClient, apiFetch } from '@/shared/api/http-client';
import type { DaoExport } from '../model/exports';

/** The drafts the caller may see: their own, never a 403 — summaries, never their proposal. */
export const fetchDaoImports = () => apiFetch<IDaoImportSummary[]>('/dao-imports');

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

/**
 * Screen 2's corrections, the whole proposal at the version read (#550): the
 * draft back, its version raised. 409 `form.errors.stale` when it changed
 * meanwhile; 400 with the path of a value refused.
 */
export const putDaoProposal = (id: string, body: IPutDaoProposal) =>
  apiFetch<IDaoImport>(`/dao-imports/${encodeURIComponent(id)}/proposal`, { method: 'PUT', data: body });

/**
 * « Créer le chantier » (#568): the worksite and its contract from the
 * proposal kept, in one transaction. Idempotent by `requestId`: sent again
 * after a cut with the same body, the same worksite.
 */
export const validateDaoImport = (id: string, body: IValidateDaoImport) =>
  apiFetch<IDaoImportValidated>(`/dao-imports/${encodeURIComponent(id)}/validate`, { method: 'POST', data: body });

/**
 * An export of a read draft, as a file (docs/29, #574): asked with the
 * session's token like any call, its bytes kept as a blob — never a link
 * opened with a token in it.
 */
export async function fetchDaoExport(id: string, which: DaoExport): Promise<Blob> {
  const response = await apiClient.get<Blob>(`/dao-imports/${encodeURIComponent(id)}/exports/${which}`, { responseType: 'blob' });
  return response.data;
}
