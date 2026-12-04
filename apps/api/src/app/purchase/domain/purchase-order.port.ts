import { IPurchaseOrder, MaterialUnit } from '@chantia/shared';
import { MaterialRef, NewPurchaseOrder } from './purchase-order';

/**
 * Purchase orders, scoped to the caller's company by the `purchase_orders`
 * table (docs/09). Reads return the full order, prices included: withholding
 * them is the query handler's job, which knows who asks.
 */
export interface PurchaseOrderPort {
  /** A current supplier of the company, or `null`. */
  findSupplier(id: string): Promise<{ id: string } | null>;
  /** The material and the unit it is counted in, or `null` when unknown to the company. */
  resolveMaterial(id: string): Promise<{ ref: MaterialRef; unit: MaterialUnit } | null>;
  /** Gives the order the next number of its year, and writes it with its lines — atomically. */
  issue(order: NewPurchaseOrder, year: number): Promise<IPurchaseOrder>;
  findById(id: string): Promise<IPurchaseOrder | null>;
  /** Newest first. */
  listForWorksite(worksiteId: string): Promise<IPurchaseOrder[]>;
  /** `null` when the order is not found. */
  cancel(id: string, change: { byId: string; reason: string; at: Date }): Promise<IPurchaseOrder | null>;
}

export const PURCHASE_ORDER_PORT = Symbol('PurchaseOrderPort');
