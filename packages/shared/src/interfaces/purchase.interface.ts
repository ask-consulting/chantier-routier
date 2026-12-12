import { PurchaseOrderStatus } from '../enums/purchase.enums';
import { MaterialUnit } from '../enums/material.enums';
import { LineReceipt, ReceiptStatus } from '../purchases/delivery-rules';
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
  /** Ordered against delivered — quantities only, so shown to whoever reads the order. */
  receipt: LineReceipt;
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
  /** Closed once partly delivered: the rest is no longer expected. */
  closedAt: string | null;
  closeReason: string | null;
  lines: IPurchaseOrderLine[];
  /** The sum of the line totals. Withheld without `budget:read`. */
  total?: number;
  /** Where the deliveries stand against the whole order. */
  receiptStatus: ReceiptStatus;
  createdAt?: string;
}

export interface ICreatePurchaseOrderLine {
  materialId: string;
  quantity: number;
  /** Per unit, in the currency's smallest unit. */
  unitPrice: number;
}

/**
 * `POST /worksites/:worksiteId/purchase-orders`, under `purchase:order`: 201
 * with the order, or 200 with the one already issued under this `clientId`.
 */
export interface ICreatePurchaseOrder {
  /**
   * Chosen by the client, once per order, and sent again with every retry: the
   * same key, by the same author on the same worksite with the same content,
   * gives back the order already issued (200) as it is now — cancelled or
   * closed since included —, never a second one nor another number. Any other
   * use of the key: 409 `purchases.errors.clientIdTaken`, field `clientId`,
   * and nothing is issued.
   */
  clientId?: string | null;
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

/** One material received, against the order line it answers. */
export interface IDeliveryLine {
  id: string;
  orderLineId: string;
  labels: Translations;
  label: string | null;
  unit: MaterialUnit;
  quantity: number;
}

/**
 * What arrived on site, against an order — counted by whoever received it.
 * The supplier's delivery note (« bon de livraison ») is its paper trail.
 *
 * `GET /worksites/:id/deliveries` (`purchase:read`): the worksite's, latest
 * first; with `?purchaseOrderId=<uuid>`, that order's only — an order of
 * another worksite gives an empty list (400 for a value that is no UUID).
 */
export interface IDelivery {
  id: string;
  worksiteId: string;
  purchaseOrderId: string;
  orderReference: string;
  supplierName: string;
  /** `YYYY-MM-DD`. */
  deliveredOn: string;
  /** The number printed on the supplier's delivery note, as written there. */
  noteNumber: string | null;
  /** A photo of that note, read through `GET /deliveries/:id/note`. */
  hasNotePhoto: boolean;
  notes: string | null;
  lines: IDeliveryLine[];
  createdAt?: string;
}

export interface ICreateDelivery {
  /**
   * Chosen by the client, once per delivery, and sent again with every retry:
   * the same key and the same content give back the delivery already recorded
   * (200), never a second one. The same key with other content: 409.
   */
  clientId?: string | null;
  /** `YYYY-MM-DD`. */
  deliveredOn: string;
  noteNumber?: string | null;
  /** A file sent to the worksite as `delivery_note`, beforehand. */
  noteFileId?: string | null;
  notes?: string | null;
  /** Only the lines that arrived; a quantity above zero each. */
  lines: { orderLineId: string; quantity: number }[];
}
