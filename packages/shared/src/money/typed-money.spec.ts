import { describe, expect, it } from 'vitest';
import { formatMoney } from './money';
import { moneyAsTyped, moneyInWords, readTypedMoney } from './typed-money';

const amount = (minor: number) => ({ kind: 'amount', minor });
const seen = (text: string) => text.replace(/[\u2066-\u2069]/g, '').replace(/[\u202f\u00a0]/g, ' ');

describe('readTypedMoney', () => {
  it.each([
    ['10 000', 10_000_000],
    ['10\u00a0000', 10_000_000],
    ['10\u202f000,500', 10_000_500],
    ['1 250 000', 1_250_000_000],
    ['10 000.500', 10_000_500],
    ['10000', 10_000_000],
    ['12,500', 12_500],
    ['12,5', 12_500],
    ['10,000', 10_000],
    ['12.5', 12_500],
    ['12.50', 12_500],
    [' 350 ', 350_000],
    ['0', 0],
    ['0,005', 5],
    ['\u0661\u0662\u066b\u0665', 12_500],
    ['\u06f1\u06f2', 12_000],
    ['\u0661\u0662\u060c\u0665', 12_500],
    ['\u0662\u0665', 25_000],
    ['\u0661\u0660\u066c\u0660\u0660\u0660', 10_000_000],
  ])('reads « %s »', (typed, minor) => expect(readTypedMoney(typed)).toEqual(amount(minor)));

  it.each([
    ['10.000', 10_000, 10_000_000],
    ['12.500', 12_500, 12_500_000],
    ['1.250', 1_250, 1_250_000],
    ['250.000', 250_000, 250_000_000],
    ['\u0661\u0660.\u0660\u0660\u0660', 10_000, 10_000_000],
  ])('never guesses « %s »: the two readings, the smaller first', (typed, small, large) => expect(readTypedMoney(typed)).toEqual({ kind: 'unclear', readings: [small, large] }));

  it.each([
    ['0.500', 500],
    ['1250.500', 1_250_500],
    ['1.250.000', 1_250_000_000],
    ['10.000,500', 10_000_500],
  ])('« %s » has one reading only: not asked', (typed, minor) => expect(readTypedMoney(typed)).toEqual(amount(minor)));

  it.each(['10 00', '1 0000', '10,000,000', '10,000.500', '10.00.000', '12,', ',5', '.500', '12,5000', '12.5000', 'dix', '10 DT', '1e3', '1 234 ,5', '+5'])('does not read « %s »', (typed) =>
    expect(readTypedMoney(typed)).toEqual({ kind: 'unread' }));

  it('an empty field is not a wrong one', () => {
    expect(readTypedMoney('')).toEqual({ kind: 'empty' });
    expect(readTypedMoney(' \u2068\u2069 ')).toEqual({ kind: 'empty' });
  });

  it('a minus only where one is taken, and never a negative zero', () => {
    expect(readTypedMoney('-12,5')).toEqual({ kind: 'unread' });
    expect(readTypedMoney('-12,5', { signed: true })).toEqual(amount(-12_500));
    expect(readTypedMoney('\u221212,5', { signed: true })).toEqual(amount(-12_500));
    expect(readTypedMoney('-10.000', { signed: true })).toEqual({ kind: 'unclear', readings: [-10_000, -10_000_000] });
    expect(readTypedMoney('-0', { signed: true })).toEqual(amount(0));
    expect(readTypedMoney('--5', { signed: true })).toEqual({ kind: 'unread' });
  });

  it('past what is counted exactly: said, not rounded', () => {
    expect(readTypedMoney('9007199254740,991')).toEqual(amount(Number.MAX_SAFE_INTEGER));
    expect(readTypedMoney('9007199254741')).toEqual({ kind: 'tooLarge' });
    expect(readTypedMoney('9'.repeat(400))).toEqual({ kind: 'tooLarge' });
  });

  it('a currency of two decimals: three digits after a point are thousands, never asked', () => {
    expect(readTypedMoney('10.000', { currency: 'EUR' })).toEqual(amount(1_000_000));
    expect(readTypedMoney('10.50', { currency: 'EUR' })).toEqual(amount(1_050));
    expect(readTypedMoney('10,500', { currency: 'EUR' })).toEqual({ kind: 'unread' });
  });
});

describe('moneyAsTyped', () => {
  it.each([
    [700_000, '700'],
    [12_125, '12,125'],
    [12_500, '12,5'],
    [10_000_000, '10 000'],
    [5, '0,005'],
    [0, '0'],
    [-12_500, '-12,5'],
  ])('%i is shown « %s »', (minor, typed) => expect(seen(moneyAsTyped(minor))).toBe(typed));

  it('reads back as itself, and so does an amount copied from a screen without its currency', () => {
    for (const minor of [0, 5, 999, 1_000, 10_000, 12_125, 700_000, 10_000_000, 1_250_000_500, -10_000, Number.MAX_SAFE_INTEGER]) {
      expect(readTypedMoney(moneyAsTyped(minor), { signed: true })).toEqual(amount(minor));
      expect(readTypedMoney(formatMoney(minor, 'ar').replace(/\u00a0.*$/, ''), { signed: true })).toEqual(amount(minor));
    }
    expect(readTypedMoney(moneyAsTyped(1_234_567, 'EUR'), { currency: 'EUR' })).toEqual(amount(1_234_567));
  });
});

describe('moneyInWords', () => {
  it.each([
    [12_500, '12 dinars 500 millimes', '12 دينار و500 مليم'],
    [10_000, '10 dinars', '10 دينار'],
    [10_000_000, '10 000 dinars', '10 000 دينار'],
    [1_000, '1 dinar', '1 دينار'],
    [1_001, '1 dinar 1 millime', '1 دينار و1 مليم'],
    [500, '500 millimes', '500 مليم'],
    [0, '0 dinar', '0 دينار'],
    [-12_500, 'moins 12 dinars 500 millimes', 'ناقص 12 دينار و500 مليم'],
  ])('%i', (minor, fr, ar) => {
    expect(seen(moneyInWords(minor, 'fr'))).toBe(fr);
    expect(seen(moneyInWords(minor, 'ar'))).toBe(ar);
  });

  it('never a plain space inside a number: an Arabic sentence would turn it around', () => {
    expect(moneyInWords(10_000_000, 'ar')).toContain('10\u202f000\u00a0');
    expect(moneyAsTyped(10_000_000)).toBe('10\u202f000');
  });

  it('is isolated, and leaves another currency to `formatMoney`', () => {
    expect(moneyInWords(1_000, 'ar')).toMatch(/^\u2068.*\u2069$/);
    expect(moneyInWords(1_050, 'fr', 'EUR')).toBe(formatMoney(1_050, 'fr', 'EUR'));
  });

  it('never says a fraction of a millime', () => {
    expect(() => moneyInWords(1.5, 'fr')).toThrow(RangeError);
    expect(() => moneyAsTyped(Number.NaN)).toThrow(RangeError);
  });
});
