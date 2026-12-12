'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/shared/api/http-client';
import { useSendOnce } from '@/shared/api/send-once';
import type { ICreateSubcontract, ICreateSubcontractStatement, ISubcontract, IUpdateSubcontract } from '@chantia/shared';
import {
  createStatement,
  createSubcontract,
  deleteSubcontract,
  fetchAmendments,
  fetchStatements,
  fetchSubcontracts,
  fetchSupplierOptions,
  subcontractKeys,
  updateSubcontract,
} from './subcontract.api';

export function useSubcontracts(worksiteId: string) {
  return useQuery({ queryKey: subcontractKeys.forWorksite(worksiteId), queryFn: () => fetchSubcontracts(worksiteId) });
}

export function useStatements(subcontractId: string, enabled = true) {
  return useQuery({ queryKey: subcontractKeys.statements(subcontractId), queryFn: () => fetchStatements(subcontractId), enabled });
}

/** Asked only with the contract's amount in hand — without `budget:read`, the route answers 403. */
export function useAmendments(subcontractId: string, enabled: boolean) {
  return useQuery({ queryKey: subcontractKeys.amendments(subcontractId), queryFn: () => fetchAmendments(subcontractId), enabled });
}

export function useSupplierOptions() {
  return useQuery({ queryKey: subcontractKeys.supplierOptions(), queryFn: fetchSupplierOptions });
}

/** Reads the contracts, their statements and amendments again. */
export function useRefreshSubcontracts(): () => Promise<void> {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: subcontractKeys.all });
}

/** Every subcontract read is refreshed after a write — or after a refusal: a 409 means what was read is old. */
function useSubcontractWrite<T>(write: (data: T) => Promise<unknown>) {
  const refresh = useRefreshSubcontracts();
  return useSendOnce({ mutationFn: write, onSuccess: refresh, onError: refresh });
}

export const useCreateSubcontract = (worksiteId: string) =>
  useSubcontractWrite((data: ICreateSubcontract) => createSubcontract(worksiteId, data));

export const useCreateStatement = (subcontractId: string) =>
  useSubcontractWrite((data: ICreateSubcontractStatement) => createStatement(subcontractId, data));

export const useUpdateSubcontract = (subcontractId: string) =>
  useSubcontractWrite((data: IUpdateSubcontract) => updateSubcontract(subcontractId, data));

/**
 * 404: deleted already, or its worksite is no longer open to this account —
 * the API does not say which. `onMissing` then, once the list was read again:
 * whether it is out of it, or the list could not be read. Not a callback of
 * `mutate`: the contract gone from the list takes its button with it.
 */
export function useDeleteSubcontract(subcontractId: string, worksiteId: string, onMissing: (listed: 'out' | 'unread') => void) {
  const queryClient = useQueryClient();
  const refresh = useRefreshSubcontracts();
  return useSendOnce({
    mutationFn: () =>
      deleteSubcontract(subcontractId).then(
        () => 'deleted' as const,
        (error: unknown) => {
          if (error instanceof ApiError && error.status === 404) {
            return 'missing' as const;
          }
          throw error;
        },
      ),
    onSuccess: async (outcome) => {
      await refresh();
      if (outcome === 'missing') {
        // Still in it: the list is the one read before — a fresh one would not hold it.
        const list = queryClient.getQueryData<ISubcontract[]>(subcontractKeys.forWorksite(worksiteId));
        onMissing(list && !list.some((one) => one.id === subcontractId) ? 'out' : 'unread');
      }
    },
    onError: refresh,
  });
}
