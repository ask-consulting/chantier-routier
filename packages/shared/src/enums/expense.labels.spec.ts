import { describe, expect, it } from 'vitest';
import { ExpensePaidFrom, ExpenseType } from './expense.enums';
import { EXPENSE_PAID_FROM_LABELS, EXPENSE_TYPE_LABELS } from './expense.labels';

describe('the expense labels', () => {
  it('name every kind and every source, in both languages', () => {
    for (const [values, labels] of [
      [Object.values(ExpenseType), EXPENSE_TYPE_LABELS],
      [Object.values(ExpensePaidFrom), EXPENSE_PAID_FROM_LABELS],
    ] as const) {
      expect(Object.keys(labels).sort()).toEqual([...values].sort());
      for (const label of Object.values(labels)) {
        expect(label.fr.trim()).not.toBe('');
        expect(label.ar.trim()).not.toBe('');
      }
    }
  });
});
