'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSendOnce } from '@/shared/api/send-once';
import type { ICreateSubcontract, ICreateSubcontractStatement, IUpdateSubcontract } from '@chantia/shared';
import {
  createStatement,
  createSubcontract,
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
