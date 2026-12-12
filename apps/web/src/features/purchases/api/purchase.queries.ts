'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSendOnce } from '@/shared/api/send-once';
import type { ICancelPurchaseOrder, ICreateDelivery, ICreatePurchaseOrder } from '@chantia/shared';
import {
  endPurchaseOrder,
  fetchOrderDeliveries,
  fetchPurchaseOrder,
  fetchPurchaseOrders,
  fetchSupplierOptions,
  issuePurchaseOrder,
  recordDelivery,
  purchaseKeys,
} from './purchase.api';

export function usePurchaseOrders(worksiteId: string) {
  return useQuery({ queryKey: purchaseKeys.forWorksite(worksiteId), queryFn: () => fetchPurchaseOrders(worksiteId) });
}

/** One order, for its page. */
export function usePurchaseOrder(orderId: string, enabled = true) {
  return useQuery({ queryKey: purchaseKeys.one(orderId), queryFn: () => fetchPurchaseOrder(orderId), enabled });
}

/** What came against one order — asked once the order, and so its worksite, is known. */
export function useOrderDeliveries(worksiteId: string | undefined, orderId: string) {
  return useQuery({
    queryKey: purchaseKeys.deliveries(orderId),
    queryFn: () => fetchOrderDeliveries(worksiteId!, orderId),
    enabled: worksiteId !== undefined,
  });
}

export function useSupplierOptions() {
  return useQuery({ queryKey: purchaseKeys.supplierOptions(), queryFn: fetchSupplierOptions });
}

export function useIssuePurchaseOrder(worksiteId: string) {
  const queryClient = useQueryClient();
  return useSendOnce({
    mutationFn: (data: ICreatePurchaseOrder) => issuePurchaseOrder(worksiteId, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: purchaseKeys.all }),
  });
}

/** Every purchase read is refreshed: the worksite's list, and the order's own page. */
export function useEndPurchaseOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ending, data }: { id: string; ending: 'cancel' | 'close'; data: ICancelPurchaseOrder }) =>
      endPurchaseOrder(id, ending, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: purchaseKeys.all }),
  });
}

/** The order, its list and its deliveries are read again. */
export function useRecordDelivery() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, data }: { orderId: string; data: ICreateDelivery }) => recordDelivery(orderId, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: purchaseKeys.all }),
  });
}

/** Reads the orders and their deliveries again, when one may have been recorded without our knowing. */
export function useRefreshPurchases(): () => void {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: purchaseKeys.all });
}
