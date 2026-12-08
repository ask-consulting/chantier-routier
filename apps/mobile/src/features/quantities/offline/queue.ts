import { ApiError, QUANTITY_ERRORS, type IRecordQuantity } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';
import { withinAge } from '@/shared/offline/device-store';
import { isDue, settled } from '@/shared/offline/retry';
import { quantityError } from '../model/quantity';

/**
 * A quantity entered on site, kept on the phone until the API has it: what the
 * request needs, and what the list shows of it — never a price.
 */
export interface QueuedQuantity {
  /** The entry's own key: its `clientId`, the same however many times it is sent. */
  key: string;
  worksiteId: string;
  taskId: string;
  taskLabel: string;
  /** The task's share of the item: the `:id` of the request. */
  shareId: string;
  itemNumber: string;
  /** The task's own quantity (docs/27): its number is internal, never shown. */
  ownMeasure?: true;
  unit: string;
  doneOn: string;
  quantity: number;
  pkStartM: number | null;
  pkEndM: number | null;
  note: string | null;
  queuedAt: number;
  attempts: number;
  nextTryAt: number;
  /** Refused by the API: said on the row, never sent again. */
  refused?: QueuedRefusal;
}

export const REFUSALS = ['dayInFuture', 'dayTooEarly', 'worksiteCompleted', 'pkBothEnds', 'pkOrder', 'notYours', 'invalid', 'taken'] as const;
export type QueuedRefusal = (typeof REFUSALS)[number];

/** An id as the API gives them: letters, digits, hyphens — never a slash or a dot. The API checks the rest. */
const ID = /^[A-Za-z0-9-]{1,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const FIELDS = new Set(['key', 'worksiteId', 'taskId', 'taskLabel', 'shareId', 'itemNumber', 'ownMeasure', 'unit', 'doneOn', 'quantity', 'pkStartM', 'pkEndM', 'note', 'queuedAt', 'attempts', 'nextTryAt', 'refused']);
const id = (value: unknown) => typeof value === 'string' && ID.test(value);
const text = (value: unknown, max: number) => typeof value === 'string' && value.length > 0 && value.length <= max;
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const metres = (value: unknown) => value === null || (Number.isInteger(value) && (value as number) >= 0);

/**
 * Whether a value read from the phone is an entry as this app writes it:
 * anything else — another version, a value written by hand, a field more
 * (a price slipped in) — is left out, never sent.
 */
export function isQueuedQuantity(value: unknown): value is QueuedQuantity {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    Object.keys(entry).every((field) => FIELDS.has(field)) &&
    id(entry.key) &&
    id(entry.worksiteId) &&
    id(entry.taskId) &&
    text(entry.taskLabel, 500) &&
    id(entry.shareId) &&
    // « task:<uuid> » for a task's own quantity: 41 characters.
    text(entry.itemNumber, 64) &&
    (entry.ownMeasure === undefined || entry.ownMeasure === true) &&
    text(entry.unit, 20) &&
    typeof entry.doneOn === 'string' &&
    DAY.test(entry.doneOn) &&
    typeof entry.quantity === 'number' &&
    Number.isFinite(entry.quantity) &&
    entry.quantity > 0 &&
    metres(entry.pkStartM) &&
    metres(entry.pkEndM) &&
    (entry.pkStartM === null) === (entry.pkEndM === null) &&
    (entry.note === null || text(entry.note, 2000)) &&
    count(entry.queuedAt) &&
    count(entry.attempts) &&
    count(entry.nextTryAt) &&
    (entry.refused === undefined || (typeof entry.refused === 'string' && (REFUSALS as readonly string[]).includes(entry.refused)))
  );
}

/** What was entered more than seven days ago is not sent — counted from when it was made. */
export function splitByAge(queue: readonly QueuedQuantity[], now: number): { fresh: QueuedQuantity[]; dropped: QueuedQuantity[] } {
  const fresh: QueuedQuantity[] = [];
  const dropped: QueuedQuantity[] = [];
  for (const entry of queue) {
    if (withinAge(entry.queuedAt, now)) {
      fresh.push(settled(entry, now));
    } else {
      dropped.push(entry);
    }
  }
  return { fresh, dropped };
}

/** The next entry to send, in the order they were made: none refused, none waiting its turn. */
export function nextDue(queue: readonly QueuedQuantity[], now: number): QueuedQuantity | undefined {
  return queue.find((entry) => entry.refused === undefined && isDue(entry, now));
}

/** Waiting to leave: not refused. */
export const waiting = (queue: readonly QueuedQuantity[]) => queue.filter((entry) => entry.refused === undefined);

/** The body of the request: the very same every time it is sent, its key with it. */
export function bodyOf(entry: QueuedQuantity): IRecordQuantity {
  return { clientId: entry.key, doneOn: entry.doneOn, quantity: entry.quantity, pkStartM: entry.pkStartM, pkEndM: entry.pkEndM, note: entry.note };
}

export type Outcome = { kind: 'retry' } | { kind: 'session' } | { kind: 'refused'; reason: QueuedRefusal };

/**
 * What a failed send means for the entry:
 * - no answer, a timeout, a server error, a limit: sent again later — under
 *   the same key, so the API keeps one;
 * - 401: the session is over — kept for the same account, who signs in again;
 * - 409 clientIdTaken: the key holds something else — said, never sent under a
 *   new key, which could record it twice;
 * - any other refusal: the API will not take it; said on the row.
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
  if ((error.fields ?? []).some((field) => field.code === QUANTITY_ERRORS.clientIdTaken)) {
    return { kind: 'refused', reason: 'taken' };
  }
  const reason = quantityError(error);
  return { kind: 'refused', reason: reason === 'offline' || reason === 'failed' ? 'invalid' : reason };
}
