import { ApiError, ExpensePaidFrom, ExpenseType, isExpenseAmount, EXPENSE_LABEL_MAX, EXPENSE_SUPPLIER_MAX, type ICreateExpense } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';
import { withinAge } from '@/shared/offline/device-store';
import { expenseError } from '../model/expense';

/**
 * An expense entered on site, kept on the phone until the API has it: the
 * person's own entry, the amount with it — the one amount the phone may hold,
 * and only until it is sent, seven days at most, or the account is left.
 * Its receipt's photo waits apart, on the « expenses » shelf, named by its key.
 */
export interface QueuedExpense {
  /** The entry's key: its `clientId`, and its photo's name. */
  key: string;
  worksiteId: string;
  worksiteName: string;
  type: ExpenseType;
  /** Whole millimes, checked by `isExpenseAmount` before it was queued. */
  amount: number;
  /** The site's day when it was entered: sent later, still that day. */
  spentOn: string;
  label: string | null;
  supplier: string | null;
  paidFrom: ExpensePaidFrom;
  withPhoto: boolean;
  /** The receipt, once on the worksite: a retry reuses it. */
  fileId?: string;
  queuedAt: number;
  attempts: number;
  nextTryAt: number;
  /** Refused by the API: the message's key, said on the row, never sent again. */
  refused?: string;
  /** Sent again under a new key after its first one was taken: perhaps recorded already. */
  restarted?: true;
}

const ID = /^[A-Za-z0-9-]{1,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const REFUSAL = /^expense\.errors\.[A-Za-z]{1,30}$/;
const TYPES = new Set<string>(Object.values(ExpenseType));
const PAID_FROM = new Set<string>(Object.values(ExpensePaidFrom));
const id = (value: unknown) => typeof value === 'string' && ID.test(value);
const textOrNull = (value: unknown, max: number) => value === null || (typeof value === 'string' && value.length > 0 && value.length <= max);
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** A value read from the phone, as this app writes it: anything else is left out, never sent. */
export function isQueuedExpense(value: unknown): value is QueuedExpense {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const expense = value as Record<string, unknown>;
  return (
    id(expense.key) &&
    id(expense.worksiteId) &&
    typeof expense.worksiteName === 'string' &&
    expense.worksiteName.length > 0 &&
    expense.worksiteName.length <= 200 &&
    typeof expense.type === 'string' &&
    TYPES.has(expense.type) &&
    isExpenseAmount(expense.amount) &&
    typeof expense.spentOn === 'string' &&
    DAY.test(expense.spentOn) &&
    textOrNull(expense.label, EXPENSE_LABEL_MAX) &&
    textOrNull(expense.supplier, EXPENSE_SUPPLIER_MAX) &&
    typeof expense.paidFrom === 'string' &&
    PAID_FROM.has(expense.paidFrom) &&
    typeof expense.withPhoto === 'boolean' &&
    (expense.fileId === undefined || id(expense.fileId)) &&
    count(expense.queuedAt) &&
    count(expense.attempts) &&
    count(expense.nextTryAt) &&
    (expense.refused === undefined || (typeof expense.refused === 'string' && REFUSAL.test(expense.refused))) &&
    (expense.restarted === undefined || expense.restarted === true)
  );
}

/** Past seven days from when it was entered, it is not sent. */
export function splitByAge(queue: readonly QueuedExpense[], now: number): { fresh: QueuedExpense[]; dropped: QueuedExpense[] } {
  const fresh: QueuedExpense[] = [];
  const dropped: QueuedExpense[] = [];
  for (const expense of queue) {
    (withinAge(expense.queuedAt, now) ? fresh : dropped).push(expense);
  }
  return { fresh, dropped };
}

/** The next to send, in the order they were entered: none refused, none waiting. */
export const nextDue = (queue: readonly QueuedExpense[], now: number) => queue.find((expense) => expense.refused === undefined && expense.nextTryAt <= now);

/** Waiting to leave: not refused. */
export const waiting = (queue: readonly QueuedExpense[]) => queue.filter((expense) => expense.refused === undefined);

export function bodyOf(expense: QueuedExpense, receiptFileId: string | null): ICreateExpense {
  return {
    clientId: expense.key,
    type: expense.type,
    amount: expense.amount,
    spentOn: expense.spentOn,
    label: expense.label,
    supplier: expense.supplier,
    paidFrom: expense.paidFrom,
    receiptFileId,
  };
}

export type Outcome = { kind: 'retry' } | { kind: 'session' } | { kind: 'refused'; reason: string };

/**
 * What a failed send means: no answer, a timeout, a server error, a limit —
 * sent again later; a 401 — kept for the same account; any other refusal — said
 * on the row, and not sent again.
 */
export function outcomeOf(error: unknown): Outcome {
  if (error instanceof NetworkError || !(error instanceof ApiError)) {
    return { kind: 'retry' };
  }
  if (error.status >= 500 || error.status === 408 || error.status === 429) {
    return { kind: 'retry' };
  }
  if (error.status === 401) {
    return { kind: 'session' };
  }
  return { kind: 'refused', reason: expenseError(error) };
}
