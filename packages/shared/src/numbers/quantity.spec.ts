import { describe, expect, it } from 'vitest';
import { formatQuantity } from './quantity';

const N = '\u202f';

describe('formatQuantity', () => {
  it.each(['fr', 'ar'] as const)('%s: thousands spaced, a comma before the decimals, Latin digits — never « 1.200 » for twelve hundred', (locale) => {
    expect(formatQuantity(1200, locale)).toBe(`1${N}200`);
    expect(formatQuantity(1.2, locale)).toBe('1,2');
    expect(formatQuantity(1234567.891, locale)).toBe(`1${N}234${N}567,891`);
    expect(formatQuantity(12, locale)).toBe('12');
    expect(formatQuantity(0, locale)).toBe('0');
  });

  it('at most three decimals, rounded once; none written when there are none', () => {
    expect(formatQuantity(1.0005, 'fr')).toBe('1,001');
    expect(formatQuantity(2.0004, 'fr')).toBe('2');
    expect(formatQuantity(0.1 + 0.2, 'fr')).toBe('0,3');
    expect(formatQuantity(999.9999, 'fr')).toBe(`1${N}000`);
  });

  it('a negative keeps its sign; one rounded to nothing is 0, never « -0 »', () => {
    expect(formatQuantity(-1500.5, 'fr')).toBe(`-1${N}500,5`);
    expect(formatQuantity(-0.0001, 'fr')).toBe('0');
  });

  it('refuses what is not a number', () => {
    expect(() => formatQuantity(Number.NaN, 'fr')).toThrow(RangeError);
    expect(() => formatQuantity(Number.POSITIVE_INFINITY, 'ar')).toThrow(RangeError);
  });
});
