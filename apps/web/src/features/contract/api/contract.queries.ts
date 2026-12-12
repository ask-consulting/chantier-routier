'use client';

import { useAccessSettled } from '@/features/auth';
import { useForgetWhenDenied } from '@/shared/lib/use-forget-when-denied';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useSendOnce } from '@/shared/api/send-once';
import type {
  IPutWorksiteContract,
  IPutWorksiteContractAmounts,
  IContractImportOptions,
  ICorrectQuantity,
  ICreateContractItem,
  IRecordQuantity,
  ITaskContractItemShare,
  IUpdateContractItem,
} from '@chantia/shared';
import { planKey } from '@/features/planning';
import {
  contractKeys,
  fetchWorksiteContract,
  fetchWorksiteContractAmounts,
  putWorksiteContract,
  putWorksiteContractAmounts,
  correctQuantity,
  createContractItem,
  deleteContractItem,
  fetchContractItems,
  fetchContractSections,
  fetchCorrections,
  fetchLinearView,
  fetchPlan,
  fetchQuantities,
  fetchTaskShares,
  importContractItems,
  previewContractImport,
  recordQuantity,
  setTaskShares,
  updateContractItem,
} from './contract.api';

/**
 * What the quantities move: every contract figure, and the progress of the
 * tasks — the plan, and « Mes chantiers » which sums it up.
 */
function refresh(queryClient: QueryClient, worksiteId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: contractKeys.all }),
    queryClient.invalidateQueries({ queryKey: planKey(worksiteId) }),
    queryClient.invalidateQueries({ queryKey: ['my-worksites'] }),
  ]);
}

/** Asked only under `contract:read` on the worksite (`enabled`); an import read again with the rest (`contractKeys.all`). */
export function useContractSections(worksiteId: string, enabled: boolean) {
  return useQuery({ queryKey: contractKeys.sections(worksiteId), queryFn: () => fetchContractSections(worksiteId), enabled });
}

/** `enabled` false — `contract:read` not held on the worksite: never asked. */
export function useContractItems(worksiteId: string, enabled = true) {
  return useQuery({ queryKey: contractKeys.items(worksiteId), queryFn: () => fetchContractItems(worksiteId), enabled });
}

/**
 * `contract:read` held on no worksite any more: everything read under it, on
 * every worksite, leaves the cache at once — the schedules, their chapters,
 * the shares, the quantities and their corrections, the linear view, the
 * market sheet and its amounts. Every route behind `contractKeys.all` asks
 * that right (security's note on #694). Called by the screens that stay — the
 * ones under the right are gone with it.
 */
export function useForgetContractWhenDenied(allowed: boolean): void {
  useForgetWhenDenied(contractKeys.all, allowed);
}

export function usePlanTasks(worksiteId: string) {
  return useQuery({ queryKey: planKey(worksiteId), queryFn: () => fetchPlan(worksiteId) });
}

export function useTaskShares(taskId: string | null) {
  return useQuery({
    queryKey: contractKeys.shares(taskId ?? ''),
    queryFn: () => fetchTaskShares(taskId!),
    enabled: taskId !== null,
  });
}

export function useTaskQuantities(worksiteId: string, taskId: string | null) {
  return useQuery({
    queryKey: contractKeys.quantities(worksiteId, taskId ?? ''),
    queryFn: () => fetchQuantities(worksiteId, taskId!),
    enabled: taskId !== null,
  });
}

export function useSaveContractItem(worksiteId: string) {
  const queryClient = useQueryClient();
  return useSendOnce({
    mutationFn: ({ id, data }: { id: string | null; data: ICreateContractItem | IUpdateContractItem }) =>
      id === null ? createContractItem(worksiteId, data as ICreateContractItem) : updateContractItem(id, data),
    onSuccess: () => refresh(queryClient, worksiteId),
  });
}

export function useDeleteContractItem(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteContractItem(id),
    onSuccess: () => refresh(queryClient, worksiteId),
  });
}

export function useSetTaskShares(worksiteId: string, taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (items: ITaskContractItemShare[]) => setTaskShares(taskId, items),
    onSuccess: () => refresh(queryClient, worksiteId),
  });
}

export function useRecordQuantity(worksiteId: string) {
  const queryClient = useQueryClient();
  return useSendOnce({
    mutationFn: ({ shareId, data }: { shareId: string; data: IRecordQuantity }) => recordQuantity(shareId, data),
    onSuccess: () => refresh(queryClient, worksiteId),
  });
}

/** Reads the quantities again, when one may have been recorded without our knowing. */
export function useRefreshContract(worksiteId: string): () => void {
  const queryClient = useQueryClient();
  return () => void refresh(queryClient, worksiteId);
}

export function useCorrectQuantity(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ entryId, data }: { entryId: string; data: ICorrectQuantity }) => correctQuantity(entryId, data),
    onSuccess: () => refresh(queryClient, worksiteId),
  });
}

/** Read when the correction dialog opens: what the entry said before. */
export function useCorrections(entryId: string) {
  return useQuery({ queryKey: contractKeys.corrections(entryId), queryFn: () => fetchCorrections(entryId) });
}

export function useLinearView(worksiteId: string, page: number) {
  return useQuery({
    queryKey: contractKeys.linear(worksiteId, page),
    queryFn: () => fetchLinearView(worksiteId, page),
    placeholderData: (previous) => previous,
  });
}

/** A file, and the sheet and quantity column it is read with: sent again on each call. */
export interface ImportRequest {
  file: File;
  options?: IContractImportOptions;
}

/** Reads a file and says what it would add. Writes nothing: nothing to refresh. */
export function usePreviewContractImport(worksiteId: string) {
  return useMutation({ mutationFn: ({ file, options }: ImportRequest) => previewContractImport(worksiteId, file, options) });
}

export function useImportContractItems(worksiteId: string) {
  const queryClient = useQueryClient();
  return useSendOnce({
    mutationFn: ({ file, options }: ImportRequest) => importContractItems(worksiteId, file, options),
    onSuccess: () => refresh(queryClient, worksiteId),
  });
}

/** The worksite's market sheet: `null` while it has none — the state every worksite starts in. */
export function useWorksiteContract(worksiteId: string, enabled = true) {
  return useQuery({ queryKey: contractKeys.sheet(worksiteId), queryFn: () => fetchWorksiteContract(worksiteId), enabled });
}

/**
 * Its facts, created or replaced. Whatever the answer, the sheet is read
 * again: written, to show it as stored; refused as changed meanwhile, to
 * start from what is there.
 */
export function usePutWorksiteContract(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: IPutWorksiteContract) => putWorksiteContract(worksiteId, data),
    // The sheet's key holds its amounts' too: a rate moves them without moving their date.
    onSettled: () => queryClient.invalidateQueries({ queryKey: contractKeys.sheet(worksiteId) }),
  });
}

/**
 * The amounts, read only when the account has `budget:read` on the worksite: otherwise never asked for.
 * Asked only with the rights settled — never alongside a reading of `/me/access` that may take the right
 * away (a focus back on the window): what is kept stays shown meanwhile.
 */
export function useWorksiteContractAmounts(worksiteId: string, enabled: boolean) {
  const settled = useAccessSettled();
  // Never read again on a focus back: react-query would send it in the same pass as `/me/access`,
  // before `settled` is read again (the tester's 403). The rights' reading turns `enabled` off; their
  // answer turns it on again, and react-query reads the stale amounts then — once, and only if this
  // screen still holds budget:read, or it is gone and asks nothing.
  return useQuery({
    queryKey: contractKeys.amounts(worksiteId),
    queryFn: () => fetchWorksiteContractAmounts(worksiteId),
    enabled: enabled && settled,
    refetchOnWindowFocus: false,
  });
}

/** The amount excluding tax: whatever the answer, the amounts are read again. */
export function usePutWorksiteContractAmounts(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: IPutWorksiteContractAmounts) => putWorksiteContractAmounts(worksiteId, data),
    onSettled: () => queryClient.invalidateQueries({ queryKey: contractKeys.amounts(worksiteId) }),
  });
}
