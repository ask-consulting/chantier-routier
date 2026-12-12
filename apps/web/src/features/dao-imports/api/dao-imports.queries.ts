'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSendOnce } from '@/shared/api/send-once';
import { ApiError, type IDaoImport, type IPutDaoProposal, type IValidateDaoImport } from '@chantia/shared';
import { fetchDaoImport, fetchDaoImports, putDaoProposal, readDaoImportAgain, uploadDaoImport, validateDaoImport } from './dao-imports.api';

export const daoImportKeys = {
  all: ['dao-imports'] as const,
  list: () => [...daoImportKeys.all, 'list'] as const,
  one: (id: string) => [...daoImportKeys.all, 'one', id] as const,
};

/** How often a draft being read is asked again (docs/29, provisional). */
export const DAO_READING_POLL_MS = 3_000;

/**
 * Asked again only while it is read. TanStack never asks while the tab is
 * hidden (`refetchIntervalInBackground` left false), and stops when the
 * screen is left: nothing keeps asking for a draft nobody looks at.
 */
export const pollWhileReading = (draft: IDaoImport | undefined): number | false => (draft?.status === 'reading' ? DAO_READING_POLL_MS : false);

export const useDaoImports = () => useQuery({ queryKey: daoImportKeys.list(), queryFn: fetchDaoImports });

export const useDaoImport = (id: string) =>
  useQuery({ queryKey: daoImportKeys.one(id), queryFn: () => fetchDaoImport(id), refetchInterval: (query) => pollWhileReading(query.state.data) });

/** A draft just written: shown at once, and the list read again. */
function useWritten() {
  const queryClient = useQueryClient();
  return (draft: IDaoImport) => {
    queryClient.setQueryData(daoImportKeys.one(draft.id), draft);
    return queryClient.invalidateQueries({ queryKey: daoImportKeys.list() });
  };
}

export function useUploadDaoImport(onProgress?: (share: number) => void) {
  const written = useWritten();
  return useSendOnce({ mutationFn: (files: readonly File[]) => uploadDaoImport(files, onProgress), onSuccess: written });
}

export function useReadDaoImportAgain() {
  const written = useWritten();
  return useMutation({ mutationFn: readDaoImportAgain, onSuccess: written });
}

/** The corrections saved: the draft as the API now keeps it, shown at once. */
export function usePutDaoProposal(id: string) {
  const written = useWritten();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: IPutDaoProposal) => putDaoProposal(id, body),
    onSuccess: written,
    // Changed meanwhile, validated, or no longer ready: what stands now is read again.
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        void queryClient.invalidateQueries({ queryKey: daoImportKeys.one(id) });
      }
    },
  });
}

/**
 * « Créer le chantier »: the draft read again after, whatever came back — made,
 * it now names its worksite; refused for a draft changed or validated
 * meanwhile (409), what stands now is shown. After a cut (no answer, or the
 * server's 5xx) the worksite may have been made all the same: read again, a
 * draft that names it shows « Ouvrir le chantier » rather than the error.
 */
export function useValidateDaoImport(id: string) {
  const queryClient = useQueryClient();
  const readAgain = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: daoImportKeys.one(id) }),
      queryClient.invalidateQueries({ queryKey: daoImportKeys.list() }),
    ]);
  return useMutation({
    mutationFn: (body: IValidateDaoImport) => validateDaoImport(id, body),
    onSuccess: readAgain,
    onError: (error) => {
      if (!(error instanceof ApiError) || error.status === 409 || error.status >= 500) {
        void readAgain();
      }
    },
  });
}
