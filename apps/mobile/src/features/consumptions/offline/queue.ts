import { ApiError, MATERIAL_UNITS, type IRecordConsumption, type MaterialUnit } from '@chantia/shared';
import { withinAge } from '@/shared/offline/device-store';
import { isDue, settled } from '@/shared/offline/retry';
import { REFUSALS, refusalOf, type ConsumptionRefusal } from '../model/consumption';

/**
 * A consumption entered on site, kept on the phone until the API has it: what
 * the request needs, and what « Envois en attente » shows of it — never a price.
 */
export interface QueuedConsumption {
  /** Its `clientId`: the same however many times it is sent. */
  key: string;
  worksiteId: string;
  taskId: string;
  taskLabel: string;
  materialId: string;
  /** The material's name in the language it was entered in, as the task's. */
  materialName: string;
  unit: MaterialUnit;
  quantity: number;
  usedOn: string;
  queuedAt: number;
  attempts: number;
  nextTryAt: number;
  /** Refused by the API: a key, said in the language of the day; never sent again. */
  refused?: ConsumptionRefusal;
  /** A line cancelled: its id. The fields above are that line's, to say which. */
  cancels?: string;
  /** A line corrected: its id; the fields above are the new line, under its own key — one write, `replace`. */
  replaces?: string;
}

const ID = /^[A-Za-z0-9-]{1,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const FIELDS = new Set(['key', 'worksiteId', 'taskId', 'taskLabel', 'materialId', 'materialName', 'unit', 'quantity', 'usedOn', 'queuedAt', 'attempts', 'nextTryAt', 'refused', 'cancels', 'replaces']);
const id = (value: unknown) => typeof value === 'string' && ID.test(value);
const text = (value: unknown, max: number) => typeof value === 'string' && value.length > 0 && value.length <= max;
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** An entry as this app writes it; anything else — a field more, a price slipped in — is left out, never sent. */
export function isQueuedConsumption(value: unknown): value is QueuedConsumption {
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
    id(entry.materialId) &&
    text(entry.materialName, 200) &&
    (MATERIAL_UNITS as readonly unknown[]).includes(entry.unit) &&
    typeof entry.quantity === 'number' &&
    Number.isFinite(entry.quantity) &&
    entry.quantity > 0 &&
    typeof entry.usedOn === 'string' &&
    DAY.test(entry.usedOn) &&
    count(entry.queuedAt) &&
    count(entry.attempts) &&
    count(entry.nextTryAt) &&
    (entry.refused === undefined || (REFUSALS as readonly unknown[]).includes(entry.refused)) &&
    (entry.cancels === undefined || id(entry.cancels)) &&
    (entry.replaces === undefined || id(entry.replaces)) &&
    (entry.cancels === undefined || entry.replaces === undefined)
  );
}

/** What was entered more than seven days ago is not sent — counted from when it was made. */
export function splitByAge(queue: readonly QueuedConsumption[], now: number): { fresh: QueuedConsumption[]; dropped: QueuedConsumption[] } {
  const fresh = queue.filter((entry) => withinAge(entry.queuedAt, now)).map((entry) => settled(entry, now));
  return { fresh, dropped: queue.filter((entry) => !withinAge(entry.queuedAt, now)) };
}

/** The next entry to send, in the order they were made: none refused, none waiting its turn. */
export const nextDue = (queue: readonly QueuedConsumption[], now: number) => queue.find((entry) => entry.refused === undefined && isDue(entry, now));

export const waiting = (queue: readonly QueuedConsumption[]) => queue.filter((entry) => entry.refused === undefined);

/** The body: the very same every time it is sent, its key with it. */
export const bodyOf = (entry: QueuedConsumption): IRecordConsumption => ({ clientId: entry.key, taskId: entry.taskId, materialId: entry.materialId, quantity: entry.quantity, usedOn: entry.usedOn });

export type Outcome = { kind: 'retry' } | { kind: 'session' } | { kind: 'done' } | { kind: 'refused'; reason: ConsumptionRefusal };

/**
 * A failed send: no answer, a server error, a limit — sent again later under
 * the same key; 401 — kept for the same account; any other refusal — kept as a
 * key on the row, never sent again (`clientIdTaken` included: a new key could
 * record it twice).
 */
export function outcomeOf(error: unknown, entry?: Pick<QueuedConsumption, 'cancels'>): Outcome {
  if (!(error instanceof ApiError) || error.status >= 500 || error.status === 408 || error.status === 429) {
    return { kind: 'retry' };
  }
  if (error.status === 401) {
    return { kind: 'session' };
  }
  const reason = refusalOf(error);
  // A cancel finding its line cancelled already is done (docs/25 §4) — a replace is not.
  return reason === 'alreadyCancelled' && entry?.cancels !== undefined ? { kind: 'done' } : { kind: 'refused', reason };
}
