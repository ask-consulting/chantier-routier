'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { IDaoImport } from '@chantia/shared';
import { fetchDaoImport, fetchDaoImports, readDaoImportAgain, uploadDaoImport } from './dao-imports.api';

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
  return useMutation({ mutationFn: (files: readonly File[]) => uploadDaoImport(files, onProgress), onSuccess: written });
}

export function useReadDaoImportAgain() {
  const written = useWritten();
  return useMutation({ mutationFn: readDaoImportAgain, onSuccess: written });
}
