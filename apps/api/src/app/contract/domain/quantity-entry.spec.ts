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
    expect(quantityEntry({ doneOn: '2026-12-05', quantity: 230, pkStartM: 1200, pkEndM: 1650, note: '  ' }, null, now)).toEqual({
      doneOn: '2026-12-05',
      quantity: 230,
      pkStartM: 1200,
      pkEndM: 1650,
      note: null,
    });
    expect(quantityEntry({ doneOn: '2026-12-01', quantity: 3 }, null, now)).toMatchObject({ pkStartM: null, pkEndM: null });
  });

  it('refuses a day not done yet, or not a day', () => {
    expect(field(() => quantityEntry({ doneOn: '2026-12-06', quantity: 1 }, null, now))).toBe('form.errors.dayInFuture');
    expect(field(() => quantityEntry({ doneOn: '2026-13-40', quantity: 1 }, null, now))).toBe('form.errors.invalid');
  });

  it('wants a day of the calendar: not 30 February, not year zero', () => {
    expect(field(() => quantityEntry({ doneOn: '2026-02-30', quantity: 1 }, null, now))).toBe('form.errors.invalid');
    expect(field(() => quantityEntry({ doneOn: '2026-12-32', quantity: 1 }, null, now))).toBe('form.errors.invalid');
    expect(field(() => quantityEntry({ doneOn: '0000-01-01', quantity: 1 }, '0000-01-01', now))).toBe('form.errors.invalid');
  });

  it('refuses a day before the worksite started, or more than a year back without a start', () => {
    expect(field(() => quantityEntry({ doneOn: '2026-11-30', quantity: 1 }, '2026-12-01', now))).toBe('form.errors.dayTooEarly');
    expect(quantityEntry({ doneOn: '2026-12-01', quantity: 1 }, '2026-12-01', now).doneOn).toBe('2026-12-01');
    expect(field(() => quantityEntry({ doneOn: '2025-12-03', quantity: 1 }, null, now))).toBe('form.errors.dayTooEarly');
    expect(quantityEntry({ doneOn: '2025-12-04', quantity: 1 }, null, now).doneOn).toBe('2025-12-04');
  });

  it('wants both ends of a stretch, in order', () => {
    expect(field(() => quantityEntry({ doneOn: '2026-12-04', quantity: 1, pkStartM: 100 }, null, now))).toBe('form.errors.pkBothEnds');
    expect(field(() => quantityEntry({ doneOn: '2026-12-04', quantity: 1, pkStartM: 500, pkEndM: 100 }, null, now))).toBe(
      'form.errors.pkOrder',
    );
  });
});
