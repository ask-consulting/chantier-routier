'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useListPages } from '@/shared/api/list-pages';
import { agrees, readsAs, useCreation } from '@/shared/api/create-again';
import { normalizeTaxId, type ICreateSupplier, type ISupplier } from '@chantia/shared';
import {
  createSupplier,
  deleteSupplier,
  fetchSuppliers,
  supplierKeys,
  updateSupplier,
  type SupplierListParams,
} from './supplier.api';

export function useSuppliers(params?: SupplierListParams) {
  return useListPages(supplierKeys.list(params), (page) => fetchSuppliers({ ...params, page }));
}

/** One of this name — and of this tax id and phone, when they were given. */
async function findSupplier(sent: ICreateSupplier): Promise<ISupplier | undefined> {
  const { items } = await fetchSuppliers({ paginated: false });
  return items.find(
    (supplier) =>
      readsAs(sent.name, supplier.name) && agrees(normalizeTaxId(sent.taxId), supplier.taxId) && agrees(sent.phone, supplier.phone),
  );
}

export function useCreateSupplier() {
  const queryClient = useQueryClient();
  const readAgain = () => queryClient.invalidateQueries({ queryKey: supplierKeys.all });
  return useCreation<ICreateSupplier, ISupplier>({ create: createSupplier, find: findSupplier, onSuccess: readAgain, readAgain });
}

export function useUpdateSupplier() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: ICreateSupplier }) => updateSupplier(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: supplierKeys.all }),
  });
}

export function useDeleteSupplier() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteSupplier,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: supplierKeys.all }),
  });
}
