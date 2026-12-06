import { describe, expect, it } from 'vitest';
import { EXPENSE_AMOUNT_MAX, isExpenseAmount, parseExpenseAmount, totalOfExpenses } from './expense-rules';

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

describe('an amount typed, as written in Tunisia', () => {
  it.each([
    ['12', 12_000],
    ['12,5', 12_500],
    ['12,500', 12_500],
    ['12.5', 12_500],
    ['0,250', 250],
    ['0,001', 1],
    [' 350 ', 350_000],
    ['1000000', EXPENSE_AMOUNT_MAX],
    ['0001000', 1_000_000],
  ])('reads %s as %i millimes', (input, millimes) => {
    expect(parseExpenseAmount(input)).toBe(millimes);
  });

  it.each(['1 234', '1.234,5', '1,234.5', '12,5001', '0', '0,000', '-5', '+5', '12,', ',5', '.5', 'abc', '', '   ', '1000001', '1000000,001', '1e3', '12 ,5', '99999999999', '99999999999999999999', '1000000000000000000000000000000,5', '١٢'])(
    'refuses « %s »',
    (input) => {
      expect(parseExpenseAmount(input)).toBeNull();
    },
  );

  it('always gives what the API takes', () => {
    for (const input of ['1', '12,5', '999999,999', '1000000']) {
      expect(isExpenseAmount(parseExpenseAmount(input))).toBe(true);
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
