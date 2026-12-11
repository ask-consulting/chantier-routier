import { describe, expect, it } from 'vitest';
import { currencyDigits, formatMoney, fromMinorUnits, roundMinor, toMinorUnits } from './money';

describe('money', () => {
  it('knows that a dinar has three decimals and a euro two', () => {
    expect(currencyDigits('TND')).toBe(3);
    expect(currencyDigits('EUR')).toBe(2);
  });

  it('assumes two decimals for a currency it does not list', () => {
    expect(currencyDigits('CAD')).toBe(2);
  });

  it('gives the same input a different meaning in each currency', () => {
    expect(toMinorUnits(6.5, 'TND')).toBe(6500);
    expect(toMinorUnits(6.5, 'EUR')).toBe(650);
    expect(fromMinorUnits(1000, 'TND')).toBe(1);
    expect(fromMinorUnits(1000, 'EUR')).toBe(10);
  });

  it('is not fooled by binary fractions', () => {
    expect(toMinorUnits(1.005, 'TND')).toBe(1005);
    expect(toMinorUnits(0.07, 'EUR')).toBe(7);
    expect(toMinorUnits(19.99, 'EUR')).toBe(1999);
  });

  it('round-trips an amount', () => {
    for (const amount of [0, 1, 6.5, 1234.567, 99999999.999]) {
      expect(fromMinorUnits(toMinorUnits(amount, 'TND'), 'TND')).toBe(amount);
    }
  });

  it('rounds to a whole unit', () => {
    expect(roundMinor(1234.5)).toBe(1235);
    expect(roundMinor(1234.4)).toBe(1234);
  });
});

describe('formatMoney (provisional display format, tech lead 2026-12-11)', () => {
  /** The visible text: the isolates taken off, the narrow no-break space shown as a plain one. */
  const seen = (text: string) => text.replace(/[\u2066\u2068\u2069]/g, '').replace(/\u202f/g, ' ').replace(/\u00a0/g, ' ');

  it('writes millimes always, a narrow no-break space between thousands, a comma before the decimals', () => {
    expect(seen(formatMoney(1_234_567, 'fr'))).toBe('1 234,567 DT');
    expect(seen(formatMoney(1_234_567, 'ar'))).toBe('1 234,567 \u062f.\u062a');
    expect(seen(formatMoney(184_500_000, 'fr'))).toBe('184 500,000 DT');
    expect(seen(formatMoney(5, 'fr'))).toBe('0,005 DT');
    expect(seen(formatMoney(0, 'fr'))).toBe('0,000 DT');
    expect(seen(formatMoney(999, 'fr'))).toBe('0,999 DT');
    expect(seen(formatMoney(1_000_000_000, 'fr'))).toBe('1 000 000,000 DT');
  });

  it('uses the exact characters agreed: U+202F between groups, U+00A0 before the currency', () => {
    const text = formatMoney(1_234_567, 'fr');
    expect([...text].map((char) => char.codePointAt(0)!.toString(16))).toEqual(
      ['2068', '2066', '31', '202f', '32', '33', '34', '2c', '35', '36', '37', '2069', 'a0', '44', '54', '2069'],
    );
  });

  it('isolates the whole, and the signed number left to right inside it: a minus never drifts in Arabic', () => {
    const text = formatMoney(-1_500, 'ar');
    expect(seen(text)).toBe('-1,500 \u062f.\u062a');
    expect(text.startsWith('\u2068\u2066-1,500\u2069')).toBe(true);
    expect(text.endsWith('\u2069')).toBe(true);
  });

  it('keeps another currency’s own decimals and writes its ISO code', () => {
    expect(seen(formatMoney(123_456, 'fr', 'EUR'))).toBe('1 234,56 EUR');
    expect(seen(formatMoney(123_456, 'ar', 'EUR'))).toBe('1 234,56 EUR');
  });

  it('never shows a fraction of a millime, NaN or an unsafe number: a bug upstream, thrown', () => {
    expect(() => formatMoney(1.5, 'fr')).toThrow(RangeError);
    expect(() => formatMoney(Number.NaN, 'fr')).toThrow(RangeError);
    expect(() => formatMoney(2 ** 53, 'fr')).toThrow(RangeError);
  });
});
