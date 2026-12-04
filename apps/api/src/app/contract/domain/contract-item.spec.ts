import { describe, expect, it } from 'vitest';
import { assertDistinctShares, tidyItem, tidyNewItem } from './contract-item';
import { DuplicateContractItemShareException, InvalidContractItemException } from './contract.exceptions';

describe('a schedule item, tidied', () => {
  it('drops stray spaces from the number, the label and the unit', () => {
    expect(tidyNewItem({ number: ' 3.2  1 ', label: ' Grave ', unit: ' m3 ', unitPrice: 42_000, contractQuantity: 1850 })).toEqual({
      number: '3.2 1',
      label: 'Grave',
      unit: 'm3',
      unitPrice: 42_000,
      contractQuantity: 1850,
    });
  });

  it('refuses a word left empty, and leaves alone what a change does not name', () => {
    expect(() => tidyItem({ unit: '   ' })).toThrow(InvalidContractItemException);
    expect(tidyItem({ label: 'Grave' })).toEqual({ label: 'Grave' });
  });

  it('takes each item once per task', () => {
    expect(() => assertDistinctShares(['a', 'b'])).not.toThrow();
    expect(() => assertDistinctShares(['a', 'b', 'a'])).toThrow(DuplicateContractItemShareException);
  });
});
