import { AbsenceKind, AbsencePart, ApiError, leaveChangeNeedsVersion, type IAttendanceDay, type IDayAbsence } from '@chantia/shared';
import { NetworkError, SessionChangedError } from '@/shared/api/http-client';
import { withinAge } from '@/shared/offline/device-store';
import { isDue, settled } from '@/shared/offline/retry';
import { attendanceError } from '../model/attendance';

/** A worker's day as the API gave it: its reason for absence, and its version. */
export interface ReadRow {
  absence: IDayAbsence | null;
  updatedAt: string;
}

/**
 * A tap of the roll call, kept on the phone until the API has it. Only what
 * the request needs: the worksite, the day, the worker, the state.
 *
 * The day is the worksite's day *when the tap was made*: sent the next
 * morning, it is still yesterday's roll call.
 */
export interface QueuedTap {
  worksiteId: string;
  date: string;
  workerId: string;
  present: boolean;
  /** Left out: the API deduces the task. */
  taskId?: string;
  /**
   * Why absent (docs/21). Left out: the API keeps what it has — a tap made
   * before a leave was set at the office never takes it off. `null`: the
   * reason taken off. A kind, never an amount.
   */
  absence?: IDayAbsence | null;
  /**
   * What the row said when the person tapped (docs/21): the API asks for that
   * version before a leave is changed (`versionOf`), and refuses the tap — 409,
   * said on the row — once the office has changed the day since. Left out: the
   * day read gave no version.
   */
  read?: ReadRow;
  queuedAt: number;
  attempts: number;
  /** Not sent before this moment: the wait after a failure. */
  nextTryAt: number;
  /**
   * Refused by the API: shown on the row, never sent again. A message key
   * (`attendance.errors.*`), said in the language of the day; a tap refused
   * before keys were kept holds a French sentence, which `t` gives back as is.
   */
  refused?: string;
}

export const sameTap = (a: Pick<QueuedTap, 'worksiteId' | 'date' | 'workerId'>, b: Pick<QueuedTap, 'worksiteId' | 'date' | 'workerId'>) =>
  a.worksiteId === b.worksiteId && a.date === b.date && a.workerId === b.workerId;

/**
 * The last state per worker and day is what is sent: five taps on the same
 * person offline are one request. A new tap starts afresh — no wait, no
 * refusal — in the place of the old one.
 *
 * Over a tap still waiting, it keeps what that one was made on: the row showed
 * the tap, not what a reading since may have found under it.
 */
export function merged(queue: readonly QueuedTap[], tap: Omit<QueuedTap, 'attempts' | 'nextTryAt' | 'refused'>): QueuedTap[] {
  const index = queue.findIndex((queued) => sameTap(queued, tap));
  const old = queue[index];
  const { read: shown, ...said } = tap;
  const read = old && old.refused === undefined ? old.read : shown;
  const fresh: QueuedTap = { ...said, ...(read ? { read } : {}), attempts: 0, nextTryAt: tap.queuedAt };
  return index === -1 ? [...queue, fresh] : queue.map((queued, at) => (at === index ? fresh : queued));
}

/** The version sent with a tap: only when it changes the leave it was made on, the day judged as it was read then. */
export const versionOf = (tap: QueuedTap) => (tap.read && leaveChangeNeedsVersion(tap.read.absence, tap) ? { expectedUpdatedAt: tap.read.updatedAt } : {});

/**
 * `tap`, made while `sent` was on its way for the same worker, now taken: it
 * goes on from the version that one wrote. Not given by the API — the row keeps
 * an absence nobody here has seen — it keeps its own, and is told.
 */
export function after(tap: QueuedTap, { entries, recordedUpdatedAt }: IAttendanceDay): QueuedTap {
  const absence = entries.find((entry) => entry.workerId === tap.workerId)?.absence ?? null;
  return recordedUpdatedAt === undefined ? tap : { ...tap, read: { absence, updatedAt: recordedUpdatedAt } };
}

/** Shared with the receptions' queue. */
export { retryDelay } from '@/shared/offline/retry';

/** What was queued more than seven days ago is not sent: the same bound as everything kept. */
/** A tap's age counts from when it was made, never from when the queue was last written. */
export function fresh(queue: readonly QueuedTap[], now: number): QueuedTap[] {
  return queue.filter((queued) => withinAge(queued.queuedAt, now)).map((queued) => settled(queued, now));
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** An id as the API writes them: a UUID, of any version, as `IsUUID('all')` takes it. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value: unknown) => typeof value === 'string' && UUID.test(value);
const text = (value: unknown, max: number) => typeof value === 'string' && value.length > 0 && value.length <= max;
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const KINDS: readonly unknown[] = Object.values(AbsenceKind);
const PARTS: readonly unknown[] = Object.values(AbsencePart);
const absence = (value: unknown) =>
  value === undefined ||
  value === null ||
  (typeof value === 'object' &&
    Object.keys(value).length === 2 &&
    KINDS.includes((value as Record<string, unknown>).kind) &&
    PARTS.includes((value as Record<string, unknown>).part));

const row = (value: unknown) => {
  const read = value as Record<string, unknown> | null | undefined;
  return read === undefined || (typeof read === 'object' && read !== null && read.absence !== undefined && absence(read.absence) && text(read.updatedAt, 40));
};

/**
 * Whether a value read from the phone is a tap as this app writes it:
 * anything else — another version, a value written by hand — is left out,
 * never sent.
 */
export function isQueuedTap(value: unknown): value is QueuedTap {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const tap = value as Record<string, unknown>;
  return (
    id(tap.worksiteId) &&
    id(tap.workerId) &&
    typeof tap.date === 'string' &&
    DAY.test(tap.date) &&
    typeof tap.present === 'boolean' &&
    (tap.taskId === undefined || id(tap.taskId)) &&
    absence(tap.absence) &&
    // An absence goes with an absent day only: the mobile sets it under « Absent ».
    (tap.present === false || tap.absence === undefined) &&
    row(tap.read) &&
    count(tap.queuedAt) &&
    count(tap.attempts) &&
    count(tap.nextTryAt) &&
    (tap.refused === undefined || text(tap.refused, 500))
  );
}

/** The next tap to send, in the order they were made: none refused, none waiting. */
export function nextDue(queue: readonly QueuedTap[], now: number): QueuedTap | undefined {
  return queue.find((queued) => queued.refused === undefined && isDue(queued, now));
}

export type Outcome = { kind: 'sent' } | { kind: 'retry' } | { kind: 'session' } | { kind: 'refused'; message: string };

/**
 * What a failed send means for the tap:
 * - no answer, a timeout, a server error, a limit: sent again later;
 * - 401: the session is over (the client has already tried renewing) — kept
 *   for the same account, who signs in again; the same when it was over
 *   before the tap was sent;
 * - any other refusal: the API will not take it; said on the row.
 */
export function outcomeOf(error: unknown): Outcome {
  if (error instanceof SessionChangedError) {
    return { kind: 'session' };
  }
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
    return { kind: 'refused', message: attendanceError(error) };
  }
  return { kind: 'retry' };
}
