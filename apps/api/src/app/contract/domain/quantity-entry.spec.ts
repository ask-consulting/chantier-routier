import { describe, expect, it } from 'vitest';
import { InvalidQuantityEntryException } from './contract.exceptions';
import { quantityEntry } from './quantity-entry';

const now = new Date('2026-12-04T10:00:00Z');
const field = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof InvalidQuantityEntryException) {
      return error.fieldErrors?.[0]?.code;
    }
    throw error;
  }
  return null;
};

describe('a quantity, as recorded', () => {
  it('takes a day up to tomorrow on Tunis time, a stretch in order, and tidies the note', () => {
    expect(quantityEntry({ doneOn: '2026-12-05', quantity: 230, pkStartM: 1200, pkEndM: 1650, note: '  ' }, now)).toEqual({
      doneOn: '2026-12-05',
      quantity: 230,
      pkStartM: 1200,
      pkEndM: 1650,
      note: null,
    });
    expect(quantityEntry({ doneOn: '2026-12-01', quantity: 3 }, now)).toMatchObject({ pkStartM: null, pkEndM: null });
  });

  it('refuses a day not done yet, or not a day', () => {
    expect(field(() => quantityEntry({ doneOn: '2026-12-06', quantity: 1 }, now))).toBe('form.errors.dayInFuture');
    expect(field(() => quantityEntry({ doneOn: '2026-13-40', quantity: 1 }, now))).toBe('form.errors.invalid');
  });

  it('wants both ends of a stretch, in order', () => {
    expect(field(() => quantityEntry({ doneOn: '2026-12-04', quantity: 1, pkStartM: 100 }, now))).toBe('form.errors.pkBothEnds');
    expect(field(() => quantityEntry({ doneOn: '2026-12-04', quantity: 1, pkStartM: 500, pkEndM: 100 }, now))).toBe(
      'form.errors.pkOrder',
    );
  });
});
