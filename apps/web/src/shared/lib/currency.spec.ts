import { afterEach, describe, expect, it } from 'vitest';
import { amountToType, getCurrency, setCurrency, typedAmount } from './currency';

describe('the session currency', () => {
  afterEach(() => setCurrency(null));

  it('is the dinar until a session says otherwise', () => {
    expect(getCurrency()).toBe('TND');
    expect(typedAmount('6,5')).toBe(6500);
    expect(amountToType(6500)).toBe('6,5');
  });

  it('gives nothing to send from an empty box, one not understood, or « 10.000 » not chosen yet', () => {
    for (const typed of ['', 'dix', '10.000']) {
      expect(typedAmount(typed)).toBeNull();
    }
    expect(amountToType(null)).toBe('');
    expect(amountToType(undefined)).toBe('');
    expect(typedAmount(amountToType(10_000_000))).toBe(10_000_000);
  });

  it('follows the organization', () => {
    setCurrency('EUR');

    expect(typedAmount('6,5')).toBe(650);
    expect(amountToType(650)).toBe('6,5');
  });
});
