import type { IExpense } from '../interfaces/expense.interface';

/** The bounds of an entry, the same for the API and the forms. */
export const EXPENSE_LABEL_MAX = 200;
export const EXPENSE_SUPPLIER_MAX = 200;
export const EXPENSE_REASON_MAX = 500;
/** 1,000,000 TND, in millimes: beyond it, a typing slip. */
export const EXPENSE_AMOUNT_MAX = 1_000_000_000;
/** An expense is paid, not planned: at most tomorrow (Tunis time), for a day ending past midnight. */
export const EXPENSE_DAYS_AHEAD_MAX = 1;

/** An amount the expense routes take: whole millimes, above zero, at most `EXPENSE_AMOUNT_MAX`. Never a float. */
export function isExpenseAmount(amount: unknown): amount is number {
  return typeof amount === 'number' && Number.isSafeInteger(amount) && amount > 0 && amount <= EXPENSE_AMOUNT_MAX;
}

/**
 * The amount typed in a form, in whole millimes — or null. As written in
 * Tunisia: a comma or a point before at most three decimals (« 12,500 » is
 * 12.5 TND), nothing else — no thousands separator (« 1 234 » or « 1.234,5 »
 * would be read two ways), no sign. Counted on the digits, never through a
 * float, then held to what the API takes (`isExpenseAmount`). The web and the
 * phone read an amount the same way.
 */
export function parseExpenseAmount(input: string): number | null {
  const match = /^(\d+)(?:[.,](\d{1,3}))?$/.exec(input.trim());
  if (!match) {
    return null;
  }
  const [, whole = '', decimals = ''] = match;
  // A very long run of digits loses precision here, but only far above the
  // bound: rounding never brings it back under, and it is refused.
  const millimes = Number(whole) * 1000 + Number(decimals.padEnd(3, '0'));
  return isExpenseAmount(millimes) ? millimes : null;
}

/** What the expenses cost, in millimes: the cancelled ones count for nothing. */
export function totalOfExpenses(expenses: readonly Pick<IExpense, 'amount' | 'cancelledAt'>[]): number {
  return expenses.reduce((total, expense) => (expense.cancelledAt === null ? total + expense.amount : total), 0);
}
