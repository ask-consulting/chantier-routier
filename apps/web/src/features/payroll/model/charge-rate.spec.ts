import { describe, expect, it } from 'vitest';
import { chargeRateField, exportFileName, formatChargeRate, readChargeRate } from './charge-rate';

describe('the employer charge rate, as typed (docs/34 §4.2)', () => {
  it('reads a percent with two decimals at most, a comma or a point, into basis points', () => {
    expect(readChargeRate('25,75')).toBe(2575);
    expect(readChargeRate(' 25.75 ')).toBe(2575);
    expect(readChargeRate('25,5')).toBe(2550);
    expect(readChargeRate('0')).toBe(0);
    expect(readChargeRate('100')).toBe(10_000);
  });

  it('reads an empty field as not set — never as 0', () => {
    expect(readChargeRate('')).toBeNull();
    expect(readChargeRate('   ')).toBeNull();
  });

  it('refuses what is not a rate, and past 100 %', () => {
    expect(['25,755', '25 %', '-1', 'abc', '1 000', ',5'].map(readChargeRate)).toEqual(['notARate', 'notARate', 'notARate', 'notARate', 'notARate', 'notARate']);
    expect(['100,01', '101', '999'].map(readChargeRate)).toEqual(['tooLarge', 'tooLarge', 'tooLarge']);
  });

  it('shows basis points back as typed, and nothing when not set', () => {
    expect([2575, 2550, 2500, 5, 0].map(chargeRateField)).toEqual(['25,75', '25,5', '25', '0,05', '0']);
    expect(chargeRateField(null)).toBe('');
    expect(chargeRateField(undefined)).toBe('');
    for (const bp of [1, 9, 10, 99, 2575, 10_000]) {
      expect(readChargeRate(chargeRateField(bp))).toBe(bp);
    }
  });

  it('says the rate in the page’s language', () => {
    expect(formatChargeRate(2575, 'fr').replace(/\s/g, ' ')).toBe('25,75 %');
  });

  it('names the file from the month, never from the answer — and a month that is not one names nothing', () => {
    expect(exportFileName('2026-11')).toBe('paie-2026-11.csv');
    for (const bad of ['2026-13', '2026-1', '../2026-11', '2026-11/x', '']) {
      expect(() => exportFileName(bad)).toThrow(RangeError);
    }
  });
});
