import { describe, expect, it } from 'vitest';
import { WORKSITE_CONTRACT_LIMITS } from '../interfaces/worksite-contract.interface';
import { contractualEndDateOf, daysUntil, worksiteContractAmountsOf } from './worksite-contract-rules';

const none = { vatPermille: null, retentionPermille: null, performanceBondPermille: null, penaltyPerDayDivisor: null, penaltyCapPermille: null };
const tunisian = { vatPermille: 190, retentionPermille: 50, performanceBondPermille: 30, penaltyPerDayDivisor: 2000, penaltyCapPermille: 50 };

describe('worksiteContractAmountsOf', () => {
  it('works out a tender’s amounts from 700 000 DT excluding tax', () => {
    expect(worksiteContractAmountsOf(700_000_000, tunisian)).toEqual({
      amountExclTax: 700_000_000,
      vat: 133_000_000,
      amountInclTax: 833_000_000,
      performanceBond: 21_000_000,
      retention: 35_000_000,
      penaltyPerDay: 350_000,
      penaltyCap: 35_000_000,
    });
  });

  it('rounds half a millime up, and just under half down', () => {
    // 5 × 190 / 1000 = 0.95 → 1 ; 50 × 10 / 1000 = 0.5 → 1 ; 49 × 10 / 1000 = 0.49 → 0
    expect(worksiteContractAmountsOf(5, { ...none, vatPermille: 190 }).vat).toBe(1);
    expect(worksiteContractAmountsOf(50, { ...none, vatPermille: 10 }).vat).toBe(1);
    expect(worksiteContractAmountsOf(49, { ...none, vatPermille: 10 }).vat).toBe(0);
    // 1000 / 2000 = 0.5 → 1 ; 999 / 2000 → 0
    expect(worksiteContractAmountsOf(1000, { ...none, penaltyPerDayDivisor: 2000 }).penaltyPerDay).toBe(1);
    expect(worksiteContractAmountsOf(999, { ...none, penaltyPerDayDivisor: 2000 }).penaltyPerDay).toBe(0);
  });

  it('gives 0 at a rate of 0 and on an amount of 0, never null', () => {
    expect(worksiteContractAmountsOf(700_000_000, { ...tunisian, vatPermille: 0 })).toMatchObject({ vat: 0, amountInclTax: 700_000_000 });
    expect(worksiteContractAmountsOf(0, tunisian)).toEqual({ amountExclTax: 0, vat: 0, amountInclTax: 0, performanceBond: 0, retention: 0, penaltyPerDay: 0, penaltyCap: 0 });
  });

  it('stays exact at the cap and a rate of 1000 — no float drift', () => {
    const max = WORKSITE_CONTRACT_LIMITS.amountExclTax;
    const at = worksiteContractAmountsOf(max, { vatPermille: 1000, retentionPermille: 1000, performanceBondPermille: 999, penaltyPerDayDivisor: 3, penaltyCapPermille: 1 });
    expect(at).toEqual({
      amountExclTax: max,
      vat: max,
      amountInclTax: 2 * max,
      performanceBond: 999_000_000_000,
      retention: max,
      penaltyPerDay: 333_333_333_333,
      penaltyCap: 1_000_000_000,
    });
    expect(Number.isSafeInteger(at.amountInclTax)).toBe(true);
  });

  it('gives null where a figure is missing: no amount, or a rate left empty', () => {
    expect(worksiteContractAmountsOf(null, tunisian)).toEqual({ amountExclTax: null, vat: null, amountInclTax: null, performanceBond: null, retention: null, penaltyPerDay: null, penaltyCap: null });
    expect(worksiteContractAmountsOf(700_000_000, none)).toEqual({ amountExclTax: 700_000_000, vat: null, amountInclTax: null, performanceBond: null, retention: null, penaltyPerDay: null, penaltyCap: null });
  });
});

describe('worksiteContractAmountsOf, on figures being typed', () => {
  it('gives null for what an amount out of bounds would give, never throws: not whole, below 0, past the cap', () => {
    for (const amount of [1.5, -1, WORKSITE_CONTRACT_LIMITS.amountExclTax + 1, Number.NaN]) {
      expect(worksiteContractAmountsOf(amount, tunisian)).toEqual({ amountExclTax: null, vat: null, amountInclTax: null, performanceBond: null, retention: null, penaltyPerDay: null, penaltyCap: null });
    }
  });

  it('gives null for the figure a rate out of bounds gives, the others as they are', () => {
    expect(worksiteContractAmountsOf(700_000_000, { ...tunisian, vatPermille: 1001 })).toMatchObject({ vat: null, amountInclTax: null, retention: 35_000_000 });
    expect(worksiteContractAmountsOf(700_000_000, { ...tunisian, retentionPermille: -1 })).toMatchObject({ retention: null, vat: 133_000_000 });
    expect(worksiteContractAmountsOf(700_000_000, { ...tunisian, performanceBondPermille: 2.5 })).toMatchObject({ performanceBond: null });
    for (const divisor of [0, -2000, 0.5, 100_001]) {
      expect(worksiteContractAmountsOf(700_000_000, { ...tunisian, penaltyPerDayDivisor: divisor })).toMatchObject({ penaltyPerDay: null, penaltyCap: 35_000_000 });
    }
  });
});

describe('contractualEndDateOf', () => {
  it('is null for a date that is not one, or a duration out of bounds — never a rolled-over day, never a throw', () => {
    for (const date of ['2027-02-30', '2027-13-01', '01/02/2027', '2027-2-1', '']) {
      expect(contractualEndDateOf(date, 30)).toBeNull();
    }
    for (const days of [0, -5, 1.5, WORKSITE_CONTRACT_LIMITS.durationDays + 1]) {
      expect(contractualEndDateOf('2027-01-01', days)).toBeNull();
    }
  });

  it('counts the order to start as the first day: 30 days from 2027-01-01 end on 2027-01-30', () => {
    expect(contractualEndDateOf('2027-01-01', 30)).toBe('2027-01-30');
    expect(contractualEndDateOf('2027-01-01', 1)).toBe('2027-01-01');
  });

  it('counts calendar days, across months and a leap day', () => {
    expect(contractualEndDateOf('2027-02-01', 120)).toBe('2027-05-31');
    expect(contractualEndDateOf('2028-02-28', 2)).toBe('2028-02-29');
  });

  it('is null without the order to start or the duration', () => {
    expect(contractualEndDateOf(null, 120)).toBeNull();
    expect(contractualEndDateOf('2027-02-01', null)).toBeNull();
  });
});

describe('daysUntil', () => {
  it('counts whole days to the last day: 0 on it, below 0 past it — across a month and a leap day', () => {
    expect(daysUntil('2027-01-30', '2027-01-18')).toBe(12);
    expect(daysUntil('2027-01-30', '2027-01-30')).toBe(0);
    expect(daysUntil('2027-01-30', '2027-02-02')).toBe(-3);
    expect(daysUntil('2028-03-01', '2028-02-28')).toBe(2);
  });

  it('says nothing of what is not a day', () => {
    expect(daysUntil('2027-1-30', '2027-01-18')).toBeNull();
    expect(daysUntil('2027-01-30', 'today')).toBeNull();
  });
});
