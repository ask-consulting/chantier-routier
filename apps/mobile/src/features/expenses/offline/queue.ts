import { ApiError, ExpensePaidFrom, ExpenseType, isExpenseAmount, EXPENSE_LABEL_MAX, EXPENSE_SUPPLIER_MAX, type ICreateExpense, EXPENSE_ERRORS } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';
import { withinAge } from '@/shared/offline/device-store';
import { isDue, settled } from '@/shared/offline/retry';
import { EXPENSE_REFUSALS, expenseError } from '../model/expense';
import { paysMachine } from '../model/machine';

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
  /** An advance's worker, who receives it (docs/21 §3): sent as kept, part of what its key names. */
  workerId?: string;
  /** The machine a fuel or repair expense pays, if one was chosen (docs/30 §12.4): sent as kept. */
  equipmentId?: string;
  /** The contract a « Sous-traitance » expense pays (docs/35 §5): its id alone, never its name. Absent: outside any. */
  subcontractId?: string;
  withPhoto: boolean;
  /** The receipt, once on the worksite: a retry reuses it. */
  fileId?: string;
  /** Its photo left the phone (iOS emptied its caches): held until the person retakes it or sends without. */
  photoLost?: true;
  /** How many times the API refused its receipt's file (purged, say): sent again from the phone, `LOCAL_ERROR_TRIES` times at most. */
  resent?: number;
  queuedAt: number;
  attempts: number;
  nextTryAt: number;
  /** Refused by the API: the message's key, said on the row, never sent again. */
  refused?: string;
}

const ID = /^[A-Za-z0-9-]{1,64}$/;
/** The key is the phone's own `randomUUID`: anything else was not written by this app. */
export const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELDS = new Set(['key', 'worksiteId', 'worksiteName', 'type', 'amount', 'spentOn', 'label', 'supplier', 'paidFrom', 'workerId', 'equipmentId', 'subcontractId', 'withPhoto', 'fileId', 'photoLost', 'resent', 'queuedAt', 'attempts', 'nextTryAt', 'refused']);
/** A local error — a bug, not the network — is tried this many times, then said. */
export const LOCAL_ERROR_TRIES = 5;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TYPES = new Set<string>(Object.values(ExpenseType));
const PAID_FROM = new Set<string>(Object.values(ExpensePaidFrom));
const id = (value: unknown) => typeof value === 'string' && ID.test(value);
/** Null, or words: never empty, never only spaces. */
const textOrNull = (value: unknown, max: number) => value === null || (typeof value === 'string' && value.trim().length > 0 && value.length <= max);
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** A value read from the phone, as this app writes it: anything else is left out, never sent. */
export function isQueuedExpense(value: unknown): value is QueuedExpense {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const expense = value as Record<string, unknown>;
  return (
    Object.keys(expense).every((field) => FIELDS.has(field)) &&
    typeof expense.key === 'string' &&
    KEY.test(expense.key) &&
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
    // On an advance only: the API refuses it on any other kind.
    (expense.workerId === undefined || (expense.type === ExpenseType.ADVANCE && typeof expense.workerId === 'string' && KEY.test(expense.workerId))) &&
    // On a fuel or repair expense only, for the same reason.
    (expense.equipmentId === undefined || (paysMachine(expense.type) && typeof expense.equipmentId === 'string' && KEY.test(expense.equipmentId))) &&
    // On a « Sous-traitance » expense only, for the same reason.
    (expense.subcontractId === undefined || (expense.type === ExpenseType.SUBCONTRACTING && typeof expense.subcontractId === 'string' && KEY.test(expense.subcontractId))) &&
    typeof expense.withPhoto === 'boolean' &&
    (expense.fileId === undefined || id(expense.fileId)) &&
    (expense.photoLost === undefined || expense.photoLost === true) &&
    (expense.resent === undefined || count(expense.resent)) &&
    count(expense.queuedAt) &&
    count(expense.attempts) &&
    count(expense.nextTryAt) &&
    (expense.refused === undefined || (typeof expense.refused === 'string' && EXPENSE_REFUSALS.has(expense.refused)))
  );
}

/** Past seven days from when it was entered, it is not sent. */
export function splitByAge(queue: readonly QueuedExpense[], now: number): { fresh: QueuedExpense[]; dropped: QueuedExpense[] } {
  const fresh: QueuedExpense[] = [];
  const dropped: QueuedExpense[] = [];
  for (const expense of queue) {
    if (withinAge(expense.queuedAt, now)) {
      fresh.push(settled(expense, now));
    } else {
      dropped.push(expense);
    }
  }
  return { fresh, dropped };
}

/** The next to send, in the order they were entered: none refused, none waiting, none whose photo is lost. */
export const nextDue = (queue: readonly QueuedExpense[], now: number) =>
  queue.find((expense) => expense.refused === undefined && !expense.photoLost && isDue(expense, now));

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
    // Absent when none was kept — an entry from before — so its body, and its key's, stays what it was.
    ...(expense.workerId === undefined ? {} : { workerId: expense.workerId }),
    ...(expense.equipmentId === undefined ? {} : { equipmentId: expense.equipmentId }),
    ...(expense.subcontractId === undefined ? {} : { subcontractId: expense.subcontractId }),
  };
}

export type Outcome = { kind: 'retry' } | { kind: 'session' } | { kind: 'resendReceipt' } | { kind: 'refused'; reason: string };

/**
 * What a failed send means: no answer, a timeout, a server error, a limit —
 * sent again later; a 401 — kept for the same account; its receipt's file
 * refused (purged while the phone was late, say) or taken by another expense —
 * sent again from the phone;
 * any other refusal — said on the row, and not sent again. An error of the app itself would fail the
 * same way each time: tried `LOCAL_ERROR_TRIES` times, then said.
 */
export function outcomeOf(error: unknown, attempts: number, onContract = false): Outcome {
  if (error instanceof NetworkError) {
    return { kind: 'retry' };
  }
  if (!(error instanceof ApiError)) {
    return attempts + 1 >= LOCAL_ERROR_TRIES ? { kind: 'refused', reason: 'expense.errors.app' } : { kind: 'retry' };
  }
  if (error.status >= 500 || error.status === 408 || error.status === 429) {
    return { kind: 'retry' };
  }
  if (error.status === 401) {
    return { kind: 'session' };
  }
  // The API answers a known key before it looks at the receipt
  // (expense.handlers.ts): a receipt taken is another expense's file, nothing
  // recorded under this key — sent again, like a file it no longer has.
  const fields = error.fields ?? [];
  if (
    (error.status === 400 && fields.some((field) => field.field === 'receiptFileId')) ||
    (error.status === 409 && fields.some((field) => field.code === EXPENSE_ERRORS.receiptTaken))
  ) {
    return { kind: 'resendReceipt' };
  }
  return { kind: 'refused', reason: expenseError(error, onContract) };
}
