import { describe, expect, it } from 'vitest';
import { itemAllocation, lineValue, normalizeItemNumber } from './contract-rules';

describe('contract rules', () => {
  it('keeps an item number as printed, without stray spaces', () => {
    expect(normalizeItemNumber('  3.2.1 ')).toBe('3.2.1');
    expect(normalizeItemNumber('A  12\tbis')).toBe('A 12 bis');
  });

  it('values a quantity once, to the smallest unit', () => {
    expect(lineValue(1850, 42_000)).toBe(77_700_000);
    expect(lineValue(0.333, 1001)).toBe(333);
    expect(lineValue(0, 42_000)).toBe(0);
  });

  it('adds up the shares to the thousandth, and says when they exceed the contract', () => {
    expect(itemAllocation(100, [33.3, 33.3, 33.4])).toEqual({ allocated: 100, overAllocated: false });
    expect(itemAllocation(100, [60, 40.001])).toEqual({ allocated: 100.001, overAllocated: true });
    expect(itemAllocation(100, [])).toEqual({ allocated: 0, overAllocated: false });
  });
});
