import { ExpensePaidFrom, ExpenseType } from '../enums/expense.enums';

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
