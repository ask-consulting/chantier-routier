import { describe, expect, it } from 'vitest';
import {
  CONTRACT_QUANTITY_MAX,
  CONTRACT_UNIT_PRICE_MAX,
  isSafeValue,
  itemAllocation,
  latestEntryDay,
  lineValue,
  normalizeItemNumber,
  taskProgressFromQuantities,
} from './contract-rules';

describe('contract rules', () => {
  it('keeps an item number as printed, without stray spaces', () => {
    expect(normalizeItemNumber('  3.2.1 ')).toBe('3.2.1');
    expect(normalizeItemNumber('A  12\tbis')).toBe('A 12 bis');
  });

  it('values a quantity once, to the smallest unit', () => {
    expect(lineValue(1850, 42_000)).toBe(77_700_000);
    expect(lineValue(0.333, 1001)).toBe(333);
    expect(lineValue(0, 42_000)).toBe(0);
    expect(lineValue(0.0005, 1000)).toBe(1);
  });

  it('stays exact where floating point would drift', () => {
    // Exactly 43 384 108 830 477.498: floating point says .5, and Math.round a millime more.
    expect(51_497.951 * 842_443_398).toBe(43_384_108_830_477.5);
    expect(lineValue(51_497.951, 842_443_398)).toBe(43_384_108_830_477);
    expect(isSafeValue(99_999_999_999, 1_000_000_000_000)).toBe(false);
  });

  it('bounds the schedule so that no value of it needs checking against a price', () => {
    expect(isSafeValue(CONTRACT_QUANTITY_MAX, CONTRACT_UNIT_PRICE_MAX)).toBe(true);
    expect(CONTRACT_QUANTITY_MAX * CONTRACT_UNIT_PRICE_MAX).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER);
  });

  it('adds up the shares to the thousandth, and says when they exceed the contract', () => {
    expect(itemAllocation(100, [33.3, 33.3, 33.4])).toEqual({ allocated: 100, overAllocated: false });
    expect(itemAllocation(100, [60, 40.001])).toEqual({ allocated: 100.001, overAllocated: true });
    expect(itemAllocation(100, [])).toEqual({ allocated: 0, overAllocated: false });
  });

  it('weighs a task’s lines by what they are worth, each done to 100 % at most', () => {
    expect(
      taskProgressFromQuantities([
        { planned: 100, done: 50, unitPrice: 3000 }, // worth 300 000, half done
        { planned: 10, done: 20, unitPrice: 10_000 }, // worth 100 000, over: counted 100 %
      ]),
    ).toBe(63); // (150 000 + 100 000) / 400 000
  });

  it('weighs by quantity while no line has a price, and skips a line planned at 0', () => {
    expect(
      taskProgressFromQuantities([
        { planned: 30, done: 30, unitPrice: 0 },
        { planned: 10, done: 0, unitPrice: 0 },
        { planned: 0, done: 5, unitPrice: 0 },
      ]),
    ).toBe(75);
    expect(taskProgressFromQuantities([{ planned: 0, done: 0, unitPrice: 1000 }])).toBeNull();
    expect(taskProgressFromQuantities([])).toBeNull();
  });

  it('accepts a quantity for tomorrow at the latest, on Tunis time', () => {
    // 23:30 UTC on 4 December is already 00:30 on the 5th in Tunis.
    expect(latestEntryDay(new Date('2026-12-04T23:30:00Z'))).toBe('2026-12-06');
    expect(latestEntryDay(new Date('2026-12-04T10:00:00Z'))).toBe('2026-12-05');
  });
});
