import { describe, expect, it } from 'vitest';
import { durationFromRates, shareDays } from './duration';

describe('shareDays', () => {
  it('divides the quantity by the rate, a started day counted whole', () => {
    expect(shareDays(1850, 250)).toBe(8);
    expect(shareDays(1000, 250)).toBe(4);
  });

  it('counts to the thousandth: 10 at 0.1 a day is 100 days, not 101', () => {
    expect(shareDays(10, 0.1)).toBe(100);
    expect(shareDays(0.3, 0.1)).toBe(3);
  });

  it('is never less than a day', () => {
    expect(shareDays(0.001, 500)).toBe(1);
  });
});

describe('durationFromRates', () => {
  it('takes the longest share: the crews of one task work side by side', () => {
    expect(
      durationFromRates([
        { contractItemId: 'base', plannedQuantity: 1850, dailyRate: 250 },
        { contractItemId: 'tack', plannedQuantity: 12_000, dailyRate: 4000 },
      ]),
    ).toEqual({ days: 8, setBy: 'base' });
  });

  it('leaves out a share with no rate, or nothing planned', () => {
    expect(
      durationFromRates([
        { contractItemId: 'a', plannedQuantity: 500, dailyRate: null },
        { contractItemId: 'b', plannedQuantity: 0, dailyRate: 100 },
        { contractItemId: 'c', plannedQuantity: 300, dailyRate: 100 },
      ]),
    ).toEqual({ days: 3, setBy: 'c' });
  });

  it('says nothing when no share has both: the planning’s dates stand', () => {
    expect(durationFromRates([])).toBeNull();
    expect(durationFromRates([{ contractItemId: 'a', plannedQuantity: 500, dailyRate: null }])).toBeNull();
  });
});
