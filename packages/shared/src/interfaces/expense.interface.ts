import { ExpensePaidFrom, ExpenseType } from '../enums/expense.enums';

/*
 * The routes (API):
 * - GET  /worksites/:worksiteId/expenses          expense:read   → IExpense[] (cancelled ones included)
 * - GET  /worksites/:worksiteId/expenses/mine     expense:record → IExpense[], the caller's own only
 * - POST /worksites/:worksiteId/expenses          expense:record ICreateExpense → 201 IExpense;
 *                                                 200 with the same IExpense when its clientId was already recorded
 * - POST /expenses/:id/cancel                     expense:manage ICancelExpense → 200 IExpense
 * - GET  /expenses/:id/receipt                    expense:read, or its author → { url, expiresAt }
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
  /** In the currency's smallest unit (millimes). */
  amount: number;
  /** `YYYY-MM-DD`: the day it was paid. */
  spentOn: string;
  label: string | null;
  supplier: string | null;
  paidFrom: ExpensePaidFrom;
  /** A task of the worksite; null: the worksite's general costs. */
  taskId: string | null;
  /** A photo of the receipt, read through `GET /expenses/:id/receipt`. */
  hasReceipt: boolean;
  /** Who entered it; null for the rows from before it was recorded. */
  recordedById: string | null;
  cancelledAt: string | null;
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
  amount: number;
  /** `YYYY-MM-DD`. */
  spentOn: string;
  label?: string | null;
  supplier?: string | null;
  paidFrom: ExpensePaidFrom;
  taskId?: string | null;
  /** A file sent to the worksite as `expense_receipt`, beforehand. */
  receiptFileId?: string | null;
}

export interface ICancelExpense {
  reason: string;
}

/** The codes the expense routes answer with, in `errors[].code`. */
export const EXPENSE_ERRORS = {
  /** 400: a field is wrong (`field` names it). */
  invalid: 'form.errors.invalid',
  /** 409: this clientId already names another entry; do not take it as recorded. */
  clientIdTaken: 'expenses.errors.clientIdTaken',
  /** 409: already cancelled. */
  alreadyCancelled: 'expenses.errors.alreadyCancelled',
  /** 409 on a planning delete: expenses, even cancelled, are booked on its tasks. */
  planHasExpenses: 'form.errors.planHasExpenses',
} as const;
