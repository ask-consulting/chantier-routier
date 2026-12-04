import { PurchaseOrderStatus } from '../enums/purchase.enums';
import { MaterialUnit } from '../enums/material.enums';
import { Translations } from './equipment.interface';

/**
 * One line of an order: a material, how much, at what price. The unit and the
 * price are frozen on the line — changing the catalog later does not rewrite
 * an order already sent to the supplier.
 */
export interface IPurchaseOrderLine {
  id: string;
  /** A material of the catalog, or one of the organization's own. */
  materialId: string;
  /** The catalog's labels; empty for an organization's own material, see `label`. */
  labels: Translations;
  /** Set for an organization's own material, `null` for one of the catalog. */
  label: string | null;
  unit: MaterialUnit;
  quantity: number;
  /** Per unit, in the currency's smallest unit. Withheld without `budget:read`. */
  unitPrice?: number;
  /** `quantity × unitPrice`, rounded once. Withheld like it. */
  lineTotal?: number;
}

export interface IPurchaseOrder {
  id: string;
  worksiteId: string;
  supplierId: string;
  supplierName: string;
  /** « BC-2026-0007 » — see `purchaseOrderReference`. */
  reference: string;
  status: PurchaseOrderStatus;
  /** `YYYY-MM-DD`. */
  orderedOn: string;
  /** `YYYY-MM-DD`, or `null` when no date was agreed. */
  expectedOn: string | null;
  notes: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  lines: IPurchaseOrderLine[];
  /** The sum of the line totals. Withheld without `budget:read`. */
  total?: number;
  createdAt?: string;
}

export interface ICreatePurchaseOrderLine {
  materialId: string;
  quantity: number;
  /** Per unit, in the currency's smallest unit. */
  unitPrice: number;
}

export interface ICreatePurchaseOrder {
  supplierId: string;
  /** `YYYY-MM-DD`. */
  orderedOn: string;
  expectedOn?: string | null;
  notes?: string | null;
  lines: ICreatePurchaseOrderLine[];
}

export interface ICancelPurchaseOrder {
  reason: string;
}
