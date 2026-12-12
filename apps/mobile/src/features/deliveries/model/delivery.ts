import {
  ApiError,
  lineReceipt,
  PurchaseOrderStatus,
  type ICreateDelivery,
  type IPurchaseOrder,
  type IPurchaseOrderLine,
  type LineReceipt,
  type Locale,
} from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';
import { isStorageFull } from '@/shared/api/storage-full';

/** An order line as the delivery reads it: what it is, its unit, where it stands — never a price. */
export type ReceivableLine = Pick<IPurchaseOrderLine, 'id' | 'labels' | 'label' | 'unit' | 'receipt'>;

/** An order as the delivery reads it: quantities only. */
export interface ReceivableOrder extends Pick<IPurchaseOrder, 'id' | 'reference' | 'supplierName' | 'status' | 'expectedOn' | 'receiptStatus'> {
  lines: ReceivableLine[];
}

/** « 12 », « 12,5 », « 7.250 » → a quantity; `null` for anything not above zero. */
export function parseQuantity(input: string): number | null {
  const normalised = input.replace(/[\s  ]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,3})?$/.test(normalised)) {
    return null;
  }
  const value = Number(normalised);
  return value > 0 ? value : null;
}

/** « 7,5 », never « 7.5 »: how a quantity reads on a Tunisian delivery note. */
export function formatQuantity(value: number): string {
  return String(Math.round(value * 1000) / 1000).replace('.', ',');
}

/**
 * A quantity with its material's unit, agreed with the number (« 6 sacs »,
 * « 2 كياس »): one left-to-right piece, so an Arabic sentence never turns it round.
 */
export const amountOf = (quantity: number, unit: string, t: (key: string, values?: Record<string, string | number>) => string) =>
  `\u2066${formatQuantity(quantity)} ${t(`unitsCounted.${unit}`, { count: quantity })}\u2069`;

/** The organization's own name for its material, else the catalog's in the language, else in French. */
export function lineName(line: Pick<ReceivableLine, 'label' | 'labels'>, locale: Locale): string {
  return line.label ?? line.labels[locale] ?? line.labels.fr ?? Object.values(line.labels)[0] ?? '';
}

/**
 * The orders a truck may bring: those still ordered — neither cancelled nor
 * closed. One already complete stays: more than ordered is accepted, and shows.
 * The one expected soonest first; one without a date last.
 */
export function receivableOrders(orders: readonly ReceivableOrder[]): ReceivableOrder[] {
  return orders
    .filter((order) => order.status === PurchaseOrderStatus.ORDERED)
    .sort((a, b) => (a.expectedOn ?? '9999-12-31').localeCompare(b.expectedOn ?? '9999-12-31') || a.reference.localeCompare(b.reference));
}

/**
 * Every line at what is still to come — the « all the rest came » button. Not
 * the starting point: a truck rarely brings the whole rest, and a field already
 * filled is a field nobody checks.
 */
export function remainingOf(order: Pick<ReceivableOrder, 'lines'>): Record<string, string> {
  return Object.fromEntries(order.lines.map((line) => [line.id, line.receipt.remaining > 0 ? formatQuantity(line.receipt.remaining) : '']));
}

/** Where a line would stand with what is typed — the same rule the API applies. */
export function previewLine(line: Pick<ReceivableLine, 'receipt'>, typed: string): LineReceipt {
  const quantity = parseQuantity(typed);
  const { ordered, delivered } = line.receipt;
  return lineReceipt(ordered, quantity === null ? [delivered] : [delivered, quantity]);
}

export type DeliveryError = 'order' | 'nothing' | 'quantity';

/**
 * The first thing wrong, in the order the form asks for it. An empty line did
 * not arrive; a line typed but unreadable is an error, not « nothing ».
 */
export function validateDelivery(order: Pick<ReceivableOrder, 'lines'> | null, quantities: Record<string, string>): DeliveryError | null {
  if (!order) {
    return 'order';
  }
  const typed = order.lines.map((line) => (quantities[line.id] ?? '').trim()).filter(Boolean);
  if (typed.length === 0) {
    return 'nothing';
  }
  return typed.every((value) => parseQuantity(value) !== null) ? null : 'quantity';
}

/**
 * What is sent: the lines typed, the note's number and photo when there are,
 * and the reception's own key — the same on every retry, so that a delivery
 * the API recorded without the phone hearing it is never recorded twice.
 */
export function deliveryOf(
  order: Pick<ReceivableOrder, 'lines'>,
  quantities: Record<string, string>,
  deliveredOn: string,
  noteNumber: string,
  noteFileId: string | null,
  clientId: string,
): ICreateDelivery {
  const lines = order.lines.flatMap((line) => {
    const quantity = parseQuantity(quantities[line.id] ?? '');
    return quantity === null ? [] : [{ orderLineId: line.id, quantity }];
  });
  const number = noteNumber.trim();
  return { clientId, deliveredOn, lines, ...(number ? { noteNumber: number } : {}), ...(noteFileId ? { noteFileId } : {}) };
}

export type SendFailure = 'offline' | 'cancelled' | 'taken' | 'gone' | 'refused' | 'space' | 'failed';

/** The API's word for a key already used by a delivery with other content. */
export const CLIENT_ID_TAKEN = 'purchases.errors.clientIdTaken';

/** Why recording failed, in a word the screen says. */
export function sendFailure(error: unknown): SendFailure {
  if (error instanceof NetworkError) {
    return 'offline';
  }
  if (isStorageFull(error)) {
    return 'space';
  }
  if (error instanceof ApiError) {
    if (error.status === 409) {
      return error.fields?.some((field) => field.code === CLIENT_ID_TAKEN) ? 'taken' : 'cancelled';
    }
    if (error.status === 404) {
      return 'gone';
    }
    if (error.status === 400 || error.status === 403) {
      return 'refused';
    }
  }
  return 'failed';
}
