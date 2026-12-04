/**
 * Where a purchase order stands. An order is never deleted: one issued by
 * mistake is cancelled, and keeps its number — the gap would be a question
 * from the accountant.
 */
export enum PurchaseOrderStatus {
  ORDERED = 'ordered',
  CANCELLED = 'cancelled',
}
