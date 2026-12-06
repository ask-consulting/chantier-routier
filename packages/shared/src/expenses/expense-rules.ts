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

/** What the expenses cost, in millimes: the cancelled ones count for nothing. */
export function totalOfExpenses(expenses: readonly Pick<IExpense, 'amount' | 'cancelledAt'>[]): number {
  return expenses.reduce((total, expense) => (expense.cancelledAt === null ? total + expense.amount : total), 0);
}
