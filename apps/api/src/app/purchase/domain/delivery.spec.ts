import { describe, expect, it } from 'vitest';
import { IPurchaseOrder, PurchaseOrderStatus } from '@chantia/shared';
import { askedDelivery, NewDelivery, sameDelivery } from './delivery';
import { DeliveryOnCancelledOrderException, InvalidDeliveryException } from './delivery.exceptions';

const order = {
  id: 'po-1',
  worksiteId: 'ws-1',
  status: PurchaseOrderStatus.ORDERED,
  lines: [{ id: 'l-1' }, { id: 'l-2' }],
} as unknown as IPurchaseOrder;

const base = {
  id: 'd-1',
  organizationId: 'org-1',
  order,
  deliveredOn: '2026-12-05',
  now: new Date('2026-12-05T10:00:00Z'),
  receivedById: 'u-1',
  lines: [{ orderLineId: 'l-1', quantity: 12.5 }],
};

describe('NewDelivery', () => {
  it('takes its worksite and order from the order, and trims what was typed', () => {
    const delivery = NewDelivery.create({ ...base, noteNumber: ' BL 004512 ', notes: '  ' });
    expect(delivery).toMatchObject({ worksiteId: 'ws-1', purchaseOrderId: 'po-1', noteNumber: 'BL 004512', notes: null });
  });

  it('accepts more than ordered — the receipt will say so', () => {
    expect(() => NewDelivery.create({ ...base, lines: [{ orderLineId: 'l-1', quantity: 9999 }] })).not.toThrow();
  });

  it('refuses a date beyond tomorrow, on Tunis time', () => {
    // 23:30 UTC on 4 December is already the 5th in Tunis: the 6th is still allowed, not the 7th.
    const now = new Date('2026-12-04T23:30:00Z');
    expect(() => NewDelivery.create({ ...base, deliveredOn: '2026-12-06', now })).not.toThrow();
    expect(() => NewDelivery.create({ ...base, deliveredOn: '2026-12-07', now })).toThrow(InvalidDeliveryException);
  });

  it('refuses a closed order: nothing more is expected', () => {
    expect(() => NewDelivery.create({ ...base, order: { ...order, status: PurchaseOrderStatus.CLOSED } })).toThrow(
      DeliveryOnCancelledOrderException,
    );
  });

  it('refuses a cancelled order', () => {
    expect(() =>
      NewDelivery.create({ ...base, order: { ...order, status: PurchaseOrderStatus.CANCELLED } }),
    ).toThrow(DeliveryOnCancelledOrderException);
  });

  it.each([
    ['no line', { lines: [] }, 'lines'],
    ['a line of another order', { lines: [{ orderLineId: 'elsewhere', quantity: 1 }] }, 'lines.0.orderLineId'],
    ['a line named twice', { lines: [{ orderLineId: 'l-1', quantity: 1 }, { orderLineId: 'l-1', quantity: 2 }] }, 'lines.1.orderLineId'],
    ['a zero quantity', { lines: [{ orderLineId: 'l-2', quantity: 0 }] }, 'lines.0.quantity'],
    ['a date that is not one', { deliveredOn: '5/12/2026' }, 'deliveredOn'],
  ])('refuses %s', (_, change, field) => {
    try {
      NewDelivery.create({ ...base, ...change });
      expect.fail('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidDeliveryException);
      expect((error as InvalidDeliveryException).fieldErrors?.[0]?.field).toBe(field);
    }
  });
});

describe('sameDelivery', () => {
  const recorded = askedDelivery('po-1', {
    deliveredOn: '2026-12-05',
    noteNumber: 'BL 7',
    lines: [
      { orderLineId: 'l-1', quantity: 3 },
      { orderLineId: 'l-2', quantity: 1.5 },
    ],
  });

  it('takes the same content for the same, the lines in any order and the note number trimmed', () => {
    expect(
      sameDelivery(
        recorded,
        askedDelivery('po-1', {
          deliveredOn: '2026-12-05',
          noteNumber: ' BL 7 ',
          noteFileId: null,
          notes: '  ',
          lines: [
            { orderLineId: 'l-2', quantity: 1.5 },
            { orderLineId: 'l-1', quantity: 3 },
          ],
        }),
      ),
    ).toBe(true);
  });

  it.each([
    ['the order', { purchaseOrderId: 'po-2' }],
    ['the day', { deliveredOn: '2026-12-04' }],
    ['the note number', { noteNumber: 'BL 8' }],
    ['the note photo', { noteFileId: 'f-1' }],
    ['the notes', { notes: 'cassé' }],
    ['a quantity', { lines: [{ orderLineId: 'l-1', quantity: 3 }, { orderLineId: 'l-2', quantity: 2 }] }],
    ['a line less', { lines: [{ orderLineId: 'l-1', quantity: 3 }] }],
  ])('tells another content apart: %s', (_what, change) => {
    expect(sameDelivery(recorded, { ...recorded, ...change })).toBe(false);
  });
});
