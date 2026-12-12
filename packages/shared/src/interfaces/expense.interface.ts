import type { ITellsApart } from '../text/tell-apart';
import { ExpensePaidFrom, ExpenseType } from '../enums/expense.enums';

/*
 * The routes (API):
 * - GET  /worksites/:worksiteId/expenses          expense:read   → IExpense[] (cancelled ones included)
 * - GET  /worksites/:worksiteId/expenses/mine     expense:record → IExpense[], the caller's own only
 * - GET  /worksites/:worksiteId/expenses/workers  expense:record → IExpenseWorker[], who an advance may go to
 * - GET  /worksites/:worksiteId/expenses/equipment?on=  expense:record → IExpenseEquipment[], the machines an
 *                                                 expense of that day may pay (docs/30 §12.4); 400 without a day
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
  /** The subcontract it pays (docs/35); absent from an API that does not send it yet. */
  subcontractId?: string | null;
  /** A photo of the receipt, read through `GET /expenses/:id/receipt`. */
  hasReceipt: boolean;
  /** Who entered it; null for the rows from before it was recorded. */
  recordedById: string | null;
  /** Their name as it read when they entered it (`namedAuthor`); null with recordedById null. */
  recordedByLabel: string | null;
  /**
   * An advance's worker — who received it, and whose pay it comes off
   * (docs/21 §3); null on every other expense, and on the advances from
   * before. Optional only so the clients' fixtures from before still type:
   * the API always sends it.
   */
  workerId?: string | null;
  /** That worker's name, as it reads now; null with workerId null. */
  workerName?: string | null;
  /** The machine a `fuel` or `repair` expense pays (docs/30 §11.4); null otherwise. Absent from an API that does not send it yet. */
  equipmentId?: string | null;
  /**
   * That machine as one line, « Niveleuse · NIV-2 »: its designation, then its
   * fleet number if it has one, as they read now — kept once it left the fleet.
   * Null with equipmentId null; absent from an API that does not send it yet.
   */
  equipmentLabel?: string | null;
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
  /**
   * On an advance only: the worker who receives it, one ever on this
   * worksite — attached to it or to one of its tasks, or with a day on it —
   * active or not (`GET …/expenses/workers` lists the active ones); deducted
   * from their pay of the month it was given (docs/21 §3). On another type,
   * or any other worker — never on this worksite, another company's, unknown:
   * the same 400 `invalid`, field `workerId`. Part of the request a `clientId` names:
   * the same key with another worker is 409 `clientIdTaken`.
   *
   * Optional for now; required on a new advance (`workerRequired`) once the
   * web and the phone send it — an advance without one stays out of the pay
   * (`unassignedAdvances`).
   */
  workerId?: string | null;
  /**
   * On a `subcontracting` payment only: the contract it pays (docs/35 §3.4),
   * of this worksite. On another type: 400 `expenseSubcontractMismatch`,
   * refused before writing. Unknown, another company's or worksite's: 404,
   * as an unknown id. Paid against a contract, it counts at the contract's
   * certified amount in the cost, not as paid.
   */
  subcontractId?: string | null;
  /**
   * On a `fuel` or `repair` expense only: the machine it pays (docs/30
   * §11.4), assigned to this worksite on `spentOn`. It then counts on that
   * machine's line of the cost, under `budget:read`, and never twice: the
   * money is the expense's, the litres of the log only say how much it ran
   * on. On another type, or a machine not assigned there that day, another
   * company's or unknown: the same 400 `invalid`, field `equipmentId`. Part
   * of the request a `clientId` names: the key again with another machine, or
   * none, is a 409.
   *
   * Not sent to an API older than it, which refuses any field it does not
   * know.
   */
  equipmentId?: string | null;
}

export interface ICancelExpense {
  /** Required, at most `EXPENSE_REASON_MAX`. */
  reason: string;
}

/**
 * A worker an advance may be given to, for the form's picker: the active
 * workers of the worksite's team — attached to it or to one of its tasks —
 * by name. Nothing else of them: no rate, no contact (`worker:read` is not
 * asked of who records an expense) — but the trade of two who have the same
 * name (`tellApart`): the advance is held back from the pay of the one chosen.
 * For the choice alone: never copied into the expense.
 */
export interface IExpenseWorker extends ITellsApart {
  id: string;
  name: string;
}

/**
 * A machine a `fuel` or `repair` expense may pay, for the form's picker: those
 * assigned to the worksite on the day asked (`on`, `YYYY-MM-DD`) — the rule the
 * writing checks. By designation, then fleet number. No price, no supplier.
 */
export interface IExpenseEquipment {
  id: string;
  designation: string;
  fleetNumber: string | null;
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
  /**
   * 400, field `workerId`: a new advance names who receives it. Declared
   * ahead — not answered yet, until the web and the phone send `workerId`.
   */
  workerRequired: 'expenses.errors.workerRequired',
  /** 409: already cancelled. */
  alreadyCancelled: 'expenses.errors.alreadyCancelled',
  /** 409 on a planning delete: expenses, even cancelled, are booked on its tasks. */
  planHasExpenses: 'form.errors.planHasExpenses',
} as const;

