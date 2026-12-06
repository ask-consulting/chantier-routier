import { describe, expect, it } from 'vitest';
import { EXPENSE_AMOUNT_MAX, isExpenseAmount, totalOfExpenses } from './expense-rules';

describe('an expense amount', () => {
  it('is whole millimes above zero, up to the bound', () => {
    expect(isExpenseAmount(1)).toBe(true);
    expect(isExpenseAmount(12_500_000)).toBe(true);
    expect(isExpenseAmount(EXPENSE_AMOUNT_MAX)).toBe(true);
  });

  it('is never a float, zero, negative, past the bound or a text', () => {
    for (const amount of [12.5, 0.1 + 0.2, 0, -1000, EXPENSE_AMOUNT_MAX + 1, Number.NaN, Infinity, '1000', null]) {
      expect(isExpenseAmount(amount)).toBe(false);
    }
  });
});

describe('the total of expenses', () => {
  it('leaves the cancelled ones out', () => {
    expect(
      totalOfExpenses([
        { amount: 100_000, cancelledAt: null },
        { amount: 999_000, cancelledAt: '2026-12-06T09:00:00.000Z' },
        { amount: 2_500, cancelledAt: null },
      ]),
    ).toBe(102_500);
    expect(totalOfExpenses([])).toBe(0);
  });
});
