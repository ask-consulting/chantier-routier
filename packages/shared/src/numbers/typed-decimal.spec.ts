import { describe, expect, it } from 'vitest';
import { readTypedDecimal } from './typed-decimal';

/** The rules themselves are tested on amounts, in `typed-money.spec.ts`. Here: what another kind of number asks for. */
describe('readTypedDecimal', () => {
  it('counts in the last decimal kept', () => {
    expect(readTypedDecimal('12,5', 3)).toEqual({ kind: 'number', value: 12_500 });
    expect(readTypedDecimal('12,5', 1)).toEqual({ kind: 'number', value: 125 });
  });

  it('asks about « 1.250 » only where three decimals are kept', () => {
    expect(readTypedDecimal('1.250', 3)).toEqual({ kind: 'unclear', readings: [1_250, 1_250_000] });
    expect(readTypedDecimal('1.250', 2)).toEqual({ kind: 'number', value: 125_000 });
  });

  it('without decimals, a whole number only', () => {
    expect(readTypedDecimal('1 250', 0)).toEqual({ kind: 'number', value: 1_250 });
    expect(readTypedDecimal('1.250', 0)).toEqual({ kind: 'number', value: 1_250 });
    expect(readTypedDecimal('12,5', 0)).toEqual({ kind: 'unread' });
  });
});
