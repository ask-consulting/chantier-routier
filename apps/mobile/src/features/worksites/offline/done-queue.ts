import { ApiError, PLAN_EDIT_ERRORS, PROGRESS_ERRORS, type IMarkTaskDone } from '@chantia/shared';
import { withinAge } from '@/shared/offline/device-store';
import { isDue, settled } from '@/shared/offline/retry';

/**
 * A task marked done on the site, kept on the phone until the API has it
 * (docs/27): the line, and the latest event the phone had read of it — a mark
 * made after another one, or after a reopening, is refused, never applied.
 */
export interface QueuedDone {
  /** Its `clientId`: sent again, the API answers the same mark (200). */
  key: string;
  worksiteId: string;
  taskId: string;
  taskLabel: string;
  /** The task's `completionId` when the box was ticked; `null` for none. */
  basedOn: string | null;
  queuedAt: number;
  attempts: number;
  nextTryAt: number;
  refused?: DoneRefusal;
}

export const DONE_REFUSALS = ['doneChanged', 'measured', 'notMarkable', 'worksiteCompleted', 'notYours', 'invalid'] as const;
export type DoneRefusal = (typeof DONE_REFUSALS)[number];

const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[A-Za-z0-9-]{1,64}$/;
const FIELDS = new Set(['key', 'worksiteId', 'taskId', 'taskLabel', 'basedOn', 'queuedAt', 'attempts', 'nextTryAt', 'refused']);
const id = (value: unknown) => typeof value === 'string' && ID.test(value);
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** A value read from the phone, as this app writes it: anything else is left out, never sent. */
export function isQueuedDone(value: unknown): value is QueuedDone {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    Object.keys(entry).every((field) => FIELDS.has(field)) &&
    typeof entry.key === 'string' &&
    KEY.test(entry.key) &&
    id(entry.worksiteId) &&
    id(entry.taskId) &&
    typeof entry.taskLabel === 'string' &&
    entry.taskLabel.length > 0 &&
    entry.taskLabel.length <= 500 &&
    (entry.basedOn === null || id(entry.basedOn)) &&
    count(entry.queuedAt) &&
    count(entry.attempts) &&
    count(entry.nextTryAt) &&
    (entry.refused === undefined || (DONE_REFUSALS as readonly unknown[]).includes(entry.refused))
  );
}

export function splitByAge(queue: readonly QueuedDone[], now: number): { fresh: QueuedDone[]; dropped: QueuedDone[] } {
  return { fresh: queue.filter((entry) => withinAge(entry.queuedAt, now)).map((entry) => settled(entry, now)), dropped: queue.filter((entry) => !withinAge(entry.queuedAt, now)) };
}

export const nextDue = (queue: readonly QueuedDone[], now: number) => queue.find((entry) => entry.refused === undefined && isDue(entry, now));
export const waiting = (queue: readonly QueuedDone[]) => queue.filter((entry) => entry.refused === undefined);
export const bodyOf = (entry: QueuedDone): IMarkTaskDone => ({ clientId: entry.key, basedOn: entry.basedOn });

export type DoneOutcome = { kind: 'retry' } | { kind: 'session' } | { kind: 'refused'; reason: DoneRefusal };

/**
 * A failed send: no answer, a server error, a limit — later, under the same
 * key; 401 — kept for the same account; any refusal — kept as a key, never
 * sent again: `doneChanged` above all, since sending it again would undo
 * what someone decided meanwhile.
 */
export function outcomeOf(error: unknown): DoneOutcome {
  if (!(error instanceof ApiError) || error.status >= 500 || error.status === 408 || error.status === 429) {
    return { kind: 'retry' };
  }
  if (error.status === 401) {
    return { kind: 'session' };
  }
  const codes = new Set((error.fields ?? []).map((field) => field.code));
  const reason: DoneRefusal = codes.has(PROGRESS_ERRORS.doneChanged)
    ? 'doneChanged'
    : codes.has(PROGRESS_ERRORS.measured)
      ? 'measured'
      : codes.has(PROGRESS_ERRORS.controlByCheck) || codes.has(PLAN_EDIT_ERRORS.taskHasChildren)
        ? 'notMarkable'
        : codes.has(PLAN_EDIT_ERRORS.worksiteCompleted)
          ? 'worksiteCompleted'
          : error.status === 403 || error.status === 404
            ? 'notYours'
            : 'invalid';
  return { kind: 'refused', reason };
}
