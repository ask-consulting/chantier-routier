import { describe, expect, it } from 'vitest';
import { InvalidQuantityEntryException } from './contract.exceptions';
import { quantityCorrection, quantityEntry } from './quantity-entry';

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

  it('goes back a year, or to the planned start when older — a worksite begun early is not refused', () => {
    // Planned for 1 December, begun on 20 November: its first quantities pass.
    expect(quantityEntry({ doneOn: '2026-11-20', quantity: 1 }, '2026-12-01', now).doneOn).toBe('2026-11-20');
    expect(field(() => quantityEntry({ doneOn: '2025-12-03', quantity: 1 }, '2026-12-01', now))).toBe('form.errors.dayTooEarly');
    // Planned two years ago: back to its start, not beyond.
    expect(quantityEntry({ doneOn: '2024-12-10', quantity: 1 }, '2024-12-01', now).doneOn).toBe('2024-12-10');
    expect(field(() => quantityEntry({ doneOn: '2024-11-30', quantity: 1 }, '2024-12-01', now))).toBe('form.errors.dayTooEarly');
    expect(field(() => quantityEntry({ doneOn: '2025-12-03', quantity: 1 }, null, now))).toBe('form.errors.dayTooEarly');
    expect(quantityEntry({ doneOn: '2025-12-04', quantity: 1 }, null, now).doneOn).toBe('2025-12-04');
  });

  it('counts the year back from the day in Tunis, half past midnight there', () => {
    const past = new Date('2026-12-04T23:30:00Z');
    expect(quantityEntry({ doneOn: '2025-12-05', quantity: 1 }, null, past).doneOn).toBe('2025-12-05');
    expect(field(() => quantityEntry({ doneOn: '2025-12-04', quantity: 1 }, null, past))).toBe('form.errors.dayTooEarly');
  });

  it('wants both ends of a stretch, in order', () => {
    expect(field(() => quantityEntry({ doneOn: '2026-12-04', quantity: 1, pkStartM: 100 }, null, now))).toBe('form.errors.pkBothEnds');
    expect(field(() => quantityEntry({ doneOn: '2026-12-04', quantity: 1, pkStartM: 500, pkEndM: 100 }, null, now))).toBe(
      'form.errors.pkOrder',
    );
  });

  it('corrects under the same rules, cancels at 0, and wants a reason', () => {
    expect(quantityCorrection({ doneOn: '2026-12-03', quantity: 0, reason: ' Doublon ' }, null, now)).toEqual({
      doneOn: '2026-12-03',
      quantity: 0,
      pkStartM: null,
      pkEndM: null,
      reason: 'Doublon',
    });
    expect(field(() => quantityCorrection({ doneOn: '2026-12-03', quantity: 23, reason: '  ' }, null, now))).toBe(
      'form.errors.required',
    );
    expect(field(() => quantityCorrection({ doneOn: '2026-12-09', quantity: 23, reason: 'x' }, null, now))).toBe(
      'form.errors.dayInFuture',
    );
    expect(field(() => quantityCorrection({ doneOn: '2026-12-03', quantity: 23, pkEndM: 5, reason: 'x' }, null, now))).toBe(
      'form.errors.pkBothEnds',
    );
  });
});
