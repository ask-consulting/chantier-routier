import { ExpensePaidFrom, ExpenseType } from '../enums/expense.enums';

/*
 * The routes (API):
 * - GET  /worksites/:worksiteId/expenses          expense:read   → IExpense[] (cancelled ones included)
 * - GET  /worksites/:worksiteId/expenses/mine     expense:record → IExpense[], the caller's own only
 * - POST /worksites/:worksiteId/expenses          expense:record ICreateExpense → 201 IExpense;
 *                                                 200 with the same IExpense when its clientId was already recorded
 * - POST /expenses/:id/cancel                     expense:manage ICancelExpense → 200 IExpense
 * - GET  /expenses/:id/receipt                    expense:read, or its author → IExpenseReceipt
 * A receipt is first sent as a file of kind `expense_receipt` (image or PDF).
 * Another company's expense, an unknown id and a worksite out of reach all
 * answer the same 404.
 */

/**
 * An expense of a worksite. Never edited and never deleted: one entered by
 * mistake is cancelled, with its reason, and entered again.
 */
export interface IExpense {
  id: string;
  worksiteId: string;
  type: ExpenseType;
  /** Whole millimes (1 TND = 1000), a safe integer above zero: never a float. */
  amount: number;
  /** `YYYY-MM-DD`: the day it was paid. */
  spentOn: string;
  label: string | null;
  supplier: string | null;
  paidFrom: ExpensePaidFrom;
  /** A task of the worksite; null: the worksite's general costs. */
  taskId: string | null;
  /** That task's label, as it reads now; null with taskId null. */
  taskLabel: string | null;
  /** A photo of the receipt, read through `GET /expenses/:id/receipt`. */
  hasReceipt: boolean;
  /** Who entered it; null for the rows from before it was recorded. */
  recordedById: string | null;
  /** Their name as it read when they entered it (`namedAuthor`); null with recordedById null. */
  recordedByLabel: string | null;
  cancelledAt: string | null;
  /** Who cancelled it, named as then; null while it counts. */
  cancelledByLabel: string | null;
  cancelReason: string | null;
  createdAt: string;
}

export interface ICreateExpense {
  /**
   * The entry's own key, made on the phone: the same entry sent twice — an
   * answer lost on the way — is recorded once.
   */
  clientId?: string | null;
  type: ExpenseType;
  /**
   * Whole millimes, above zero: 12,500 TND is `12500000`. Never a float — a
   * decimal amount is refused (400 `form.errors.invalid`, field `amount`).
   * Check it with `isExpenseAmount` before sending; at most `EXPENSE_AMOUNT_MAX`.
   */
  amount: number;
  /** `YYYY-MM-DD`, at most `EXPENSE_DAYS_AHEAD_MAX` days after today on Tunis time. */
  spentOn: string;
  /** At most `EXPENSE_LABEL_MAX`. */
  label?: string | null;
  /** At most `EXPENSE_SUPPLIER_MAX`. */
  supplier?: string | null;
  paidFrom: ExpensePaidFrom;
  taskId?: string | null;
  /** A file sent to the worksite as `expense_receipt`, beforehand. */
  receiptFileId?: string | null;
}

export interface ICancelExpense {
  /** Required, at most `EXPENSE_REASON_MAX`. */
  reason: string;
}

/** A short-lived link to the receipt's file. */
export interface IExpenseReceipt {
  url: string;
  /** ISO time: ask again after it. */
  expiresAt: string;
}

/** The codes the expense routes answer with, in `errors[].code`. */
export const EXPENSE_ERRORS = {
  /** 400: a field is wrong (`field` names it). */
  invalid: 'form.errors.invalid',
  /** 409: this clientId already names another entry; do not take it as recorded. */
  clientIdTaken: 'expenses.errors.clientIdTaken',
  /**
   * 409, field `receiptFileId`: this receipt — one the caller sent, checked
   * first — is already an expense's, cancelled ones included: the expense
   * looks recorded already. A receipt that is not the caller's, of another
   * worksite, or not a receipt stays a 400 `invalid`.
   */
  receiptTaken: 'expenses.errors.receiptTaken',
  /** 409: already cancelled. */
  alreadyCancelled: 'expenses.errors.alreadyCancelled',
  /** 409 on a planning delete: expenses, even cancelled, are booked on its tasks. */
  planHasExpenses: 'form.errors.planHasExpenses',
} as const;

