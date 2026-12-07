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
  /** One order, read alone — for its page. */
  one: (orderId: string) => [...purchaseKeys.all, 'one', orderId] as const,
  /** One order's deliveries, under the order: a delivery recorded refreshes both at once. */
  deliveries: (orderId: string) => [...purchaseKeys.one(orderId), 'deliveries'] as const,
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

/** One order, with its lines; prices only with `budget:read` on its worksite. 404 for an unknown one. */
export function fetchPurchaseOrder(orderId: string): Promise<IPurchaseOrder> {
  return apiFetch<IPurchaseOrder>(`/purchase-orders/${encodeURIComponent(orderId)}`);
}

/**
 * One order's deliveries, latest first (`purchase:read`): `?purchaseOrderId=`
 * keeps the read to them, not every delivery the worksite has had.
 */
export function fetchOrderDeliveries(worksiteId: string, orderId: string): Promise<IDelivery[]> {
  return apiFetch<IDelivery[]>(
    `/worksites/${encodeURIComponent(worksiteId)}/deliveries?purchaseOrderId=${encodeURIComponent(orderId)}`,
  );
}

/** A link to the photo of a delivery's note, signed for a few minutes. 404 when there is none. */
export function fetchDeliveryNote(deliveryId: string): Promise<{ url: string; expiresAt: string }> {
  return apiFetch<{ url: string; expiresAt: string }>(`/deliveries/${encodeURIComponent(deliveryId)}/note`);
}
