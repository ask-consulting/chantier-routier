'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSendOnce } from '@/shared/api/send-once';
import { savedNothing } from '@/shared/lib/request-id';
import type { ICreateSupplier } from '@chantia/shared';
import {
  createSupplier,
  deleteSupplier,
  fetchSuppliers,
  supplierKeys,
  updateSupplier,
  type SupplierListParams,
} from './supplier.api';

export function useSuppliers(params?: SupplierListParams) {
  return useQuery({
    queryKey: supplierKeys.list(params),
    queryFn: () => fetchSuppliers(params),
    placeholderData: (previous) => previous,
  });
}

/** Creates without an id, updates with one — the drawer does not care which. */
export function useSaveSupplier() {
  const queryClient = useQueryClient();
  return useSendOnce({
    mutationFn: ({ id, data }: { id?: string; data: ICreateSupplier }) =>
      id ? updateSupplier(id, data) : createSupplier(data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: supplierKeys.all }),
    // It may be there: the list says so before anyone enters it again.
    onError: (error) => {
      if (!savedNothing(error)) {
        void queryClient.invalidateQueries({ queryKey: supplierKeys.all });
      }
    },
  });
}

export function useDeleteSupplier() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteSupplier,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: supplierKeys.all }),
  });
}
