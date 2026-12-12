import { ApiError, EQUIPMENT_LOG_LIMITS, type ICreateEquipmentLog } from '@chantia/shared';
import { withinAge } from '@/shared/offline/device-store';
import { isDue, settled } from '@/shared/offline/retry';
import { REFUSALS, refusalOf, type LogRefusal } from '../model/log';

/**
 * A machine's day log entered on site, kept on the phone until the API has
 * it: what the request needs, and the machine's name for « Envois en
 * attente » — never a price.
 */
export interface QueuedLog {
  /** Its `clientId`: the same however many times it is sent. */
  key: string;
  worksiteId: string;
  equipmentId: string;
  designation: string;
  /** What tells two machines of the same designation apart. Left out in an entry kept before this field was. */
  fleetNumber?: string | null;
  date: string;
  meterReading: number | null;
  runningHours: number;
  breakdownHours: number;
  tankLiters: number | null;
  stationLiters: number | null;
  note: string | null;
  queuedAt: number;
  attempts: number;
  nextTryAt: number;
  /** Refused by the API: a key, said in the language of the day; never sent again. */
  refused?: LogRefusal;
}

const ID = /^[A-Za-z0-9-]{1,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const REQUIRED = 'attempts,breakdownHours,date,designation,equipmentId,key,meterReading,nextTryAt,note,queuedAt,runningHours,stationLiters,tankLiters,worksiteId';
const id = (value: unknown) => typeof value === 'string' && ID.test(value);
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const orNull = (value: unknown, check: (value: unknown) => boolean) => value === null || check(value);

/** An entry as this app writes it; anything else — a field more, a price slipped in — is left out, never sent. */
export function isQueuedLog(value: unknown): value is QueuedLog {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  // Exactly its fields: `refused` only once refused, `fleetNumber` since it is kept.
  const fields = Object.keys(entry).filter((field) => field !== 'refused' && field !== 'fleetNumber').sort().join(',');
  return (
    fields === REQUIRED &&
    id(entry.key) &&
    id(entry.worksiteId) &&
    id(entry.equipmentId) &&
    typeof entry.designation === 'string' &&
    entry.designation.length > 0 &&
    entry.designation.length <= 200 &&
    (entry.fleetNumber === undefined || orNull(entry.fleetNumber, (number) => typeof number === 'string' && number.length > 0 && number.length <= 200)) &&
    typeof entry.date === 'string' &&
    DAY.test(entry.date) &&
    orNull(entry.meterReading, count) &&
    count(entry.runningHours) &&
    count(entry.breakdownHours) &&
    orNull(entry.tankLiters, count) &&
    orNull(entry.stationLiters, count) &&
    orNull(entry.note, (note) => typeof note === 'string' && note.length <= EQUIPMENT_LOG_LIMITS.noteMax) &&
    count(entry.queuedAt) &&
    count(entry.attempts) &&
    count(entry.nextTryAt) &&
    (entry.refused === undefined || (REFUSALS as readonly unknown[]).includes(entry.refused))
  );
}

/** What was entered more than seven days ago is not sent — counted from when it was made. */
export function splitByAge(queue: readonly QueuedLog[], now: number): { fresh: QueuedLog[]; dropped: QueuedLog[] } {
  const fresh = queue.filter((entry) => withinAge(entry.queuedAt, now)).map((entry) => settled(entry, now));
  return { fresh, dropped: queue.filter((entry) => !withinAge(entry.queuedAt, now)) };
}

/** The next entry to send, in the order they were made: none refused, none waiting its turn. */
export const nextDue = (queue: readonly QueuedLog[], now: number) => queue.find((entry) => entry.refused === undefined && isDue(entry, now));

export const waiting = (queue: readonly QueuedLog[]) => queue.filter((entry) => entry.refused === undefined);

/** The body: the very same every time it is sent, its key with it. */
export const bodyOf = (entry: QueuedLog): ICreateEquipmentLog => ({
  clientId: entry.key,
  worksiteId: entry.worksiteId,
  equipmentId: entry.equipmentId,
  date: entry.date,
  meterReading: entry.meterReading,
  runningHours: entry.runningHours,
  breakdownHours: entry.breakdownHours,
  tankLiters: entry.tankLiters,
  stationLiters: entry.stationLiters,
  note: entry.note,
});

/**
 * Another log of the same machine and day, entered while the first still
 * waits: the first leaves the queue unsent — a new key for the new body,
 * never the old key reused for it (docs/30 §6).
 *
 * The worksite is not compared, on purpose: the contract holds one log per
 * machine and per day, whatever the worksite (`@@unique([equipmentId, date])`,
 * docs/30 §5). And the API never updates: the first log in stands, a second
 * gets `alreadyLogged`. An entry superseded while it was being sent may still
 * arrive — the new one is then refused and says so, to be corrected online.
 */
export const supersedes = (entry: Pick<QueuedLog, 'equipmentId' | 'date'>) => (other: QueuedLog) =>
  other.refused === undefined && other.equipmentId === entry.equipmentId && other.date === entry.date;

export type Outcome = { kind: 'retry' } | { kind: 'session' } | { kind: 'refused'; reason: LogRefusal };

/**
 * A failed send: no answer, a server error, a limit — sent again later under
 * the same key; 401 — kept for the same account; any other refusal — kept as a
 * key on the row, never sent again.
 */
export function outcomeOf(error: unknown): Outcome {
  if (!(error instanceof ApiError) || error.status >= 500 || error.status === 408 || error.status === 429) {
    return { kind: 'retry' };
  }
  return error.status === 401 ? { kind: 'session' } : { kind: 'refused', reason: refusalOf(error) };
}
