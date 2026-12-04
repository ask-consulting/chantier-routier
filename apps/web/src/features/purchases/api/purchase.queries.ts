'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ICancelPurchaseOrder, ICreateDelivery, ICreatePurchaseOrder } from '@chantia/shared';
import {
  endPurchaseOrder,
  fetchPurchaseOrders,
  fetchSupplierOptions,
  issuePurchaseOrder,
  recordDelivery,
  purchaseKeys,
} from './purchase.api';

export function usePurchaseOrders(worksiteId: string) {
  return useQuery({ queryKey: purchaseKeys.forWorksite(worksiteId), queryFn: () => fetchPurchaseOrders(worksiteId) });
}

export function useSupplierOptions() {
  return useQuery({ queryKey: purchaseKeys.supplierOptions(), queryFn: fetchSupplierOptions });
}

export function useIssuePurchaseOrder(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: ICreatePurchaseOrder) => issuePurchaseOrder(worksiteId, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: purchaseKeys.forWorksite(worksiteId) }),
  });
}

export function useEndPurchaseOrder(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ending, data }: { id: string; ending: 'cancel' | 'close'; data: ICancelPurchaseOrder }) =>
      endPurchaseOrder(id, ending, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: purchaseKeys.forWorksite(worksiteId) }),
  });
}

export function useRecordDelivery(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, data }: { orderId: string; data: ICreateDelivery }) => recordDelivery(orderId, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: purchaseKeys.forWorksite(worksiteId) }),
  });
}
