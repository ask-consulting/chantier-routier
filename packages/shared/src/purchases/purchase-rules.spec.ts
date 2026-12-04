import { describe, expect, it } from 'vitest';
import { purchaseLineTotal, purchaseOrderReference, purchaseOrderTotal } from './purchase-rules';

describe('purchase rules', () => {
  it('rounds a line once, to the smallest unit', () => {
    // 12.5 t of gravel at 18.333 TND/t: 229.1625 TND, stored as 229163 millimes.
    expect(purchaseLineTotal(12.5, 18333)).toBe(229163);
    expect(purchaseLineTotal(3, 1000)).toBe(3000);
  });

  it('adds up the stored line totals, not the raw products', () => {
    expect(purchaseOrderTotal([{ lineTotal: 229163 }, { lineTotal: 3000 }])).toBe(232163);
    expect(purchaseOrderTotal([])).toBe(0);
  });

  it('writes the reference with the year and a four-digit rank', () => {
    expect(purchaseOrderReference(2026, 7)).toBe('BC-2026-0007');
    expect(purchaseOrderReference(2027, 12345)).toBe('BC-2027-12345');
  });
});
