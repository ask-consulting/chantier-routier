import { describe, expect, it } from 'vitest';
import { MaterialUnit } from '@chantia/shared';
import { NewPurchaseOrder } from './purchase-order';
import { InvalidPurchaseOrderException } from './purchase-order.exceptions';

const gravel = { material: { catalogMaterialId: 'gravel' }, unit: MaterialUnit.TONNE, quantity: 12.5, unitPrice: 18333 };
const base = {
  id: 'po-1',
  organizationId: 'org-1',
  worksiteId: 'ws-1',
  supplierId: 's-1',
  orderedOn: '2026-12-04',
  createdById: 'u-1',
  lines: [gravel],
};

describe('NewPurchaseOrder', () => {
  it('freezes each line total, rounded once', () => {
    const order = NewPurchaseOrder.create({ ...base, notes: '  ', expectedOn: '2026-12-08' });
    expect(order.lines[0].lineTotal).toBe(229163);
    expect(order.notes).toBeNull();
    expect(order.expectedOn).toBe('2026-12-08');
  });

  it.each([
    ['no line', { lines: [] }, 'lines'],
    ['a zero quantity', { lines: [{ ...gravel, quantity: 0 }] }, 'lines.0.quantity'],
    ['a negative price', { lines: [{ ...gravel, unitPrice: -1 }] }, 'lines.0.unitPrice'],
    ['a price in fractions of a millime', { lines: [{ ...gravel, unitPrice: 1.5 }] }, 'lines.0.unitPrice'],
    ['a delivery before the order', { expectedOn: '2026-12-03' }, 'expectedOn'],
    ['a day that does not exist', { orderedOn: '2026-02-30x' }, 'orderedOn'],
  ])('refuses %s', (_, change, field) => {
    try {
      NewPurchaseOrder.create({ ...base, ...change });
      expect.fail('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidPurchaseOrderException);
      expect((error as InvalidPurchaseOrderException).fieldErrors?.[0]?.field).toBe(field);
    }
  });

  it('counts the number in the year the order is issued, on Tunis time', () => {
    // 23:30 UTC on 31 December is already 00:30 on 1 January in Tunis.
    expect(NewPurchaseOrder.yearOf(new Date('2026-12-31T23:30:00Z'))).toBe(2027);
    expect(NewPurchaseOrder.yearOf(new Date('2026-12-31T22:30:00Z'))).toBe(2026);
  });
});
