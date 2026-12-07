/**
 * The purchases feature's public surface. Everything else is private:
 * `@/features/purchases/*` is a forbidden import path.
 */

export { PurchaseOrders, type MaterialPickerComponent } from './ui/purchase-orders';
export { PurchaseOrderPage } from './ui/purchase-order-page';
