import { ApiError, type ICreateDelivery } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';
import { withinAge } from '@/shared/offline/device-store';
import { isDue, settled } from '@/shared/offline/retry';
import { STORAGE_FULL_NOTE } from '@/shared/api/storage-full';
import { sendFailure, type SendFailure } from '../model/delivery';

/**
 * A reception counted on site, kept on the phone until the API has it. What
 * the request needs, and what the list shows of it: names and quantities —
 * never a price. Its photo is kept apart, as a file named by its key.
 */
export interface QueuedReception {
  /** The reception's own key: its `clientId`, and its photo's name. */
  key: string;
  worksiteId: string;
  orderId: string;
  orderReference: string;
  supplierName: string;
  /** The worksite's day when it was counted: sent the next morning, still that day. */
  deliveredOn: string;
  lines: { orderLineId: string; quantity: number; name: string; unit: string }[];
  noteNumber?: string;
  /** A photo of the note was taken: on the phone until sent. */
  withPhoto: boolean;
  /** The photo, once on the worksite: a retry reuses it. */
  fileId?: string;
  /** The photo is no longer on the phone: not sent until retaken, or sent without it by choice. */
  photoLost?: boolean;
  queuedAt: number;
  attempts: number;
  nextTryAt: number;
  /** Refused by the API: said on the row, never sent again. */
  refused?: Exclude<SendFailure, 'offline' | 'failed'>;
}

export const MAX_LINES = 200;
/** An id as the API gives them: letters, digits, hyphens — never a slash or a dot. The API checks the rest. */
const ID = /^[A-Za-z0-9-]{1,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const REFUSALS = new Set(['cancelled', 'taken', 'gone', 'refused', 'space']);

/** A refusal, as the message its row says. */
export const refusalKey = (refused: NonNullable<QueuedReception['refused']>) => (refused === 'space' ? STORAGE_FULL_NOTE : `deliveries.send.${refused}`);

const id = (value: unknown) => typeof value === 'string' && ID.test(value);
const text = (value: unknown, max: number) => typeof value === 'string' && value.length > 0 && value.length <= max;
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/**
 * Whether a value read from the phone is a reception as this app writes it:
 * anything else — another version, a value written by hand — is left out,
 * never sent.
 */
export function isQueuedReception(value: unknown): value is QueuedReception {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const reception = value as Record<string, unknown>;
  const lines = reception.lines;
  return (
    id(reception.key) &&
    id(reception.worksiteId) &&
    id(reception.orderId) &&
    text(reception.orderReference, 40) &&
    text(reception.supplierName, 200) &&
    typeof reception.deliveredOn === 'string' &&
    DAY.test(reception.deliveredOn) &&
    Array.isArray(lines) &&
    lines.length > 0 &&
    lines.length <= MAX_LINES &&
    lines.every(
      (line: Record<string, unknown>) =>
        typeof line === 'object' &&
        line !== null &&
        id(line.orderLineId) &&
        typeof line.quantity === 'number' &&
        Number.isFinite(line.quantity) &&
        line.quantity > 0 &&
        text(line.name, 200) &&
        text(line.unit, 10),
    ) &&
    (reception.noteNumber === undefined || text(reception.noteNumber, 60)) &&
    typeof reception.withPhoto === 'boolean' &&
    (reception.fileId === undefined || id(reception.fileId)) &&
    (reception.photoLost === undefined || typeof reception.photoLost === 'boolean') &&
    count(reception.queuedAt) &&
    count(reception.attempts) &&
    count(reception.nextTryAt) &&
    (reception.refused === undefined || (typeof reception.refused === 'string' && REFUSALS.has(reception.refused)))
  );
}

/** What was queued more than seven days ago is not sent — counted from when it was made. */
export function splitByAge(queue: readonly QueuedReception[], now: number): { fresh: QueuedReception[]; dropped: QueuedReception[] } {
  const fresh: QueuedReception[] = [];
  const dropped: QueuedReception[] = [];
  for (const reception of queue) {
    if (withinAge(reception.queuedAt, now)) {
      fresh.push(settled(reception, now));
    } else {
      dropped.push(reception);
    }
  }
  return { fresh, dropped };
}

/** The next reception to send, in the order they were made: none refused, none waiting, none whose photo is lost. */
export function nextDue(queue: readonly QueuedReception[], now: number): QueuedReception | undefined {
  return queue.find((reception) => reception.refused === undefined && !reception.photoLost && isDue(reception, now));
}

/** Waiting to leave: neither refused nor held for its photo. */
export const waiting = (queue: readonly QueuedReception[]) => queue.filter((reception) => reception.refused === undefined);

/** The body of the request; the note's photo when it went up first. */
export function bodyOf(reception: QueuedReception): ICreateDelivery {
  return {
    clientId: reception.key,
    deliveredOn: reception.deliveredOn,
    lines: reception.lines.map(({ orderLineId, quantity }) => ({ orderLineId, quantity })),
    ...(reception.noteNumber ? { noteNumber: reception.noteNumber } : {}),
    ...(reception.fileId ? { noteFileId: reception.fileId } : {}),
  };
}

export type Outcome = { kind: 'retry' } | { kind: 'session' } | { kind: 'refused'; reason: NonNullable<QueuedReception['refused']> };

/**
 * What a failed send means for the reception:
 * - no answer, a timeout, a server error, a limit: sent again later;
 * - 401: the session is over — kept for the same account, who signs in again;
 * - any other refusal: the API will not take it; said on the row.
 */
export function outcomeOf(error: unknown): Outcome {
  if (error instanceof NetworkError) {
    return { kind: 'retry' };
  }
  if (error instanceof ApiError) {
    if (error.status >= 500 || error.status === 408 || error.status === 429) {
      return { kind: 'retry' };
    }
    if (error.status === 401) {
      return { kind: 'session' };
    }
    const reason = sendFailure(error);
    return { kind: 'refused', reason: reason === 'offline' || reason === 'failed' ? 'refused' : reason };
  }
  return { kind: 'retry' };
}
