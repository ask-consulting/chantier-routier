import { lineReceipt, type LineReceipt } from '@chantia/shared';
import { OPEN_ORDERS, type DemoOrder } from '@/preview';

/** A delivery counted on site. No API yet: the form says what it would record. */

/** « 12 », « 12,5 », « 7.250 » → a quantity; `null` for anything not above zero. */
export function parseQuantity(input: string): number | null {
  const normalised = input.replace(/[\s  ]/g, '').replace(',', '.');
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
 * Every line at what is still to come — the « all the rest came » button. Not
 * the starting point: a truck rarely brings the whole rest, and a field already
 * filled is a field nobody checks.
 */
export function remainingOf(order: DemoOrder): Record<string, string> {
  return Object.fromEntries(
    order.lines.map((line) => {
      const { remaining } = lineReceipt(line.ordered, [line.delivered]);
      return [line.id, remaining > 0 ? formatQuantity(remaining) : ''];
    }),
  );
}

/** Where a line would stand with what is typed — the same rule the API applies. */
export function previewLine(line: DemoOrder['lines'][number], typed: string): LineReceipt {
  const quantity = parseQuantity(typed);
  return lineReceipt(line.ordered, quantity === null ? [line.delivered] : [line.delivered, quantity]);
}

export type DeliveryError = 'order' | 'nothing' | 'quantity';

export const DELIVERY_ERRORS: Record<DeliveryError, string> = {
  order: 'Choisissez la commande livrée.',
  nothing: 'Indiquez au moins une quantité reçue.',
  quantity: 'Une quantité se lit comme 12 ou 12,5 — trois décimales au plus.',
};

/**
 * The first thing wrong, in the order the form asks for it. An empty line did
 * not arrive; a line typed but unreadable is an error, not « nothing ».
 */
export function validateDelivery(order: DemoOrder | null, quantities: Record<string, string>): DeliveryError | null {
  if (!order) {
    return 'order';
  }
  const typed = order.lines.map((line) => (quantities[line.id] ?? '').trim()).filter(Boolean);
  if (typed.length === 0) {
    return 'nothing';
  }
  return typed.every((value) => parseQuantity(value) !== null) ? null : 'quantity';
}

/** The orders still expected on a worksite. */
export function ordersFor(worksiteId: string | null): DemoOrder[] {
  return OPEN_ORDERS.filter((order) => order.worksiteId === worksiteId);
}
