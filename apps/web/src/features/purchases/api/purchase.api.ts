import type {
  ICancelPurchaseOrder,
  ICreateDelivery,
  ICreatePurchaseOrder,
  IDelivery,
  IPurchaseOrder,
  ISupplier,
} from '@chantia/shared';
import { apiFetch, type Paginated } from '@/shared/api/http-client';

/** The purchase order endpoints, and the only place they live. */

export const purchaseKeys = {
  all: ['purchase-orders'] as const,
  forWorksite: (worksiteId: string) => [...purchaseKeys.all, 'worksite', worksiteId] as const,
  /**
   * Under `suppliers`, so a change there refreshes it — but `options`, not
   * `list`: the suppliers feature keys its paginated lists there, another shape.
   */
  supplierOptions: () => ['suppliers', 'options'] as const,
};

/** Prices and totals are absent without `budget:read` on the worksite. */
export function fetchPurchaseOrders(worksiteId: string): Promise<IPurchaseOrder[]> {
  return apiFetch<IPurchaseOrder[]>(`/worksites/${worksiteId}/purchase-orders`);
}

export function issuePurchaseOrder(worksiteId: string, data: ICreatePurchaseOrder): Promise<IPurchaseOrder> {
  return apiFetch<IPurchaseOrder>(`/worksites/${worksiteId}/purchase-orders`, { method: 'POST', data });
}

/** Cancelled while nothing came; closed once something did — the rest no longer expected. */
export function endPurchaseOrder(
  id: string,
  ending: 'cancel' | 'close',
  data: ICancelPurchaseOrder,
): Promise<IPurchaseOrder> {
  return apiFetch<IPurchaseOrder>(`/purchase-orders/${id}/${ending}`, { method: 'POST', data });
}

/**
 * Every current supplier, for the order's picker — the endpoint called
 * directly: a feature does not import another one.
 */
export async function fetchSupplierOptions(): Promise<ISupplier[]> {
  return (await apiFetch<Paginated<ISupplier>>('/suppliers?paginated=false')).items;
}

/** What arrived against an order; the order then shows what is still to come. */
export function recordDelivery(orderId: string, data: ICreateDelivery): Promise<IDelivery> {
  return apiFetch<IDelivery>(`/purchase-orders/${orderId}/deliveries`, { method: 'POST', data });
}
