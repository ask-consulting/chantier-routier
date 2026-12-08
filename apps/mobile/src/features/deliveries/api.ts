import type { ICreateDelivery, IDelivery, IPurchaseOrder } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { uploadWorksitePhoto } from '@/shared/api/upload-photo';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';
import type { ReceivableOrder } from './model/delivery';

/** Per account: a company's orders never show under another. Kept in memory only. */
export const deliveryKeys = {
  orders: (accountId: string, worksiteId: string) => ['deliveries', accountId, 'orders', worksiteId] as const,
  recent: (accountId: string, worksiteId: string) => ['deliveries', accountId, 'recent', worksiteId] as const,
};

/**
 * The orders of a worksite, quantities only: the prices the API gives to whoever
 * reads budgets are dropped here, at once — the one who counts the truck has no
 * use for them, and they are never kept anywhere.
 */
export async function fetchOrders(worksiteId: string): Promise<ReceivableOrder[]> {
  const orders = (await apiClient.get<IPurchaseOrder[]>(`/worksites/${worksiteId}/purchase-orders`)).data;
  return orders.map((order) => ({
    id: order.id,
    reference: order.reference,
    supplierName: order.supplierName,
    status: order.status,
    expectedOn: order.expectedOn,
    receiptStatus: order.receiptStatus,
    lines: order.lines.map((line) => ({
      id: line.id,
      labels: line.labels,
      label: line.label,
      unit: line.unit,
      // Field by field: should the API add to it — an amount, say — none of it is kept on the phone.
      receipt: { ordered: line.receipt.ordered, delivered: line.receipt.delivered, remaining: line.receipt.remaining, status: line.receipt.status },
    })),
  }));
}

export async function fetchRecentDeliveries(worksiteId: string): Promise<IDelivery[]> {
  return (await apiClient.get<IDelivery[]>(`/worksites/${worksiteId}/deliveries`)).data;
}

/** The photo of the supplier's note, sent to the worksite before the delivery that points at it. */
export async function uploadNotePhoto(worksiteId: string, photo: PreparedPhoto, signal?: AbortSignal): Promise<string> {
  return uploadWorksitePhoto(worksiteId, 'delivery_note', photo, signal);
}

export async function recordDelivery(orderId: string, delivery: ICreateDelivery, signal?: AbortSignal): Promise<IDelivery> {
  return (await apiClient.post<IDelivery>(`/purchase-orders/${orderId}/deliveries`, delivery, { signal })).data;
}

/** A link to the note's photo that lives a few minutes: read now, never kept. */
export async function fetchNoteLink(deliveryId: string): Promise<string> {
  return (await apiClient.get<{ url: string; expiresAt: string }>(`/deliveries/${deliveryId}/note`)).data.url;
}
