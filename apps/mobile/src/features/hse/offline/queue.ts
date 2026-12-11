import { ApiError, HSE_ERRORS, HSE_LIMITS, HseEventKind, HseSeverity, type ICreateHseEvent } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';
import { withinAge } from '@/shared/offline/device-store';
import { isDue, settled } from '@/shared/offline/retry';
import { isQueuedTalk, type QueuedTalk } from './talk';

/**
 * A safety report made on site, kept on the phone until the API has it
 * (docs/36 §4): what the request needs, and nothing more — the victims by id
 * only, never a name beside a severity; a screen reads their names in the
 * day's team kept on the phone. Nothing read back is kept. No photo yet:
 * `hse_photo` is not taken by the API before its first safety PR.
 */
export interface QueuedReport {
  /** Its `requestId`: the same however many times it is sent; a new one only when the person starts again after a refusal. */
  key: string;
  worksiteId: string;
  kind: HseEventKind;
  occurredAt: string;
  description: string;
  place?: string;
  immediateActions?: string;
  /** An accident only: who was hurt, by worker id — 1 to `victimsMax`, each once. */
  victims?: string[];
  severity?: HseSeverity;
  queuedAt: number;
  attempts: number;
  nextTryAt: number;
  /** Refused by the API: a message key, said on the row, never sent again. */
  refused?: string;
  /**
   * A send went unanswered — a cut, a 5xx, 408, 429: the API may have kept it.
   * Then « Recommencer » keeps the key, and the replay gives what was kept;
   * only `requestIdTaken` — the key another's — takes a new one (as the web, #640).
   */
  answerLost?: true;
}

/** An error of the app itself fails the same way each time: tried this many times, then said. */
export const LOCAL_ERROR_TRIES = 3;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value: unknown) => typeof value === 'string' && UUID.test(value);
const text = (value: unknown, max: number) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const KINDS: readonly unknown[] = Object.values(HseEventKind);
/** What the app writes, and nothing more: a field it never writes is a value it did not make. */
const FIELDS = new Set(['key', 'worksiteId', 'kind', 'occurredAt', 'description', 'place', 'immediateActions', 'victims', 'severity', 'queuedAt', 'attempts', 'nextTryAt', 'refused', 'answerLost']);
const SEVERITIES: readonly unknown[] = Object.values(HseSeverity);

/** Whether a value read from the phone is a report as this app writes it: anything else is left out, never sent. */
export function isQueuedReport(value: unknown): value is QueuedReport {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const report = value as Record<string, unknown>;
  if (!Object.keys(report).every((field) => FIELDS.has(field))) {
    return false;
  }
  const accident = report.kind === HseEventKind.ACCIDENT;
  const victims = report.victims;
  return (
    id(report.key) &&
    id(report.worksiteId) &&
    KINDS.includes(report.kind) &&
    typeof report.occurredAt === 'string' &&
    !Number.isNaN(Date.parse(report.occurredAt)) &&
    text(report.description, HSE_LIMITS.descriptionMax) &&
    (report.place === undefined || text(report.place, HSE_LIMITS.placeMax)) &&
    (report.immediateActions === undefined || text(report.immediateActions, HSE_LIMITS.immediateActionsMax)) &&
    // An accident names its victims and says how serious; a near miss has neither.
    (accident
      ? Array.isArray(victims) &&
        victims.length > 0 &&
        victims.length <= HSE_LIMITS.victimsMax &&
        victims.every(id) &&
        new Set(victims).size === victims.length &&
        SEVERITIES.includes(report.severity)
      : victims === undefined && report.severity === undefined) &&
    count(report.queuedAt) &&
    count(report.attempts) &&
    count(report.nextTryAt) &&
    (report.refused === undefined || REFUSED.has(report.refused)) &&
    (report.answerLost === undefined || report.answerLost === true)
  );
}

/** What the queue holds: reports, and the safety talks (docs/36 §3) under the same rules. */
export type Queued = QueuedReport | QueuedTalk;

export const isTalk = (item: Queued): item is QueuedTalk => 'talk' in item;

/** A report or a talk, as this app writes them: anything else is left out, never sent. */
export const isQueued = (value: unknown): value is Queued => isQueuedReport(value) || isQueuedTalk(value, REFUSED);

/** Past seven days — counted from when it was made — it is not sent, refused or not. */
export function splitByAge(queue: readonly Queued[], now: number): { fresh: Queued[]; dropped: Queued[] } {
  const fresh: Queued[] = [];
  const dropped: Queued[] = [];
  for (const report of queue) {
    if (withinAge(report.queuedAt, now)) {
      fresh.push(settled(report, now));
    } else {
      dropped.push(report);
    }
  }
  return { fresh, dropped };
}

/** The next to send, in the order they were made: none refused, none waiting. */
export const nextDue = (queue: readonly Queued[], now: number) => queue.find((report) => report.refused === undefined && isDue(report, now));

/** Waiting to leave: not refused. */
export const waiting = (queue: readonly Queued[]) => queue.filter((report) => report.refused === undefined);

/** The body: what was kept, as it was kept. */
export function bodyOf(report: QueuedReport): ICreateHseEvent {
  return {
    requestId: report.key,
    kind: report.kind,
    occurredAt: report.occurredAt,
    description: report.description,
    ...(report.place === undefined ? {} : { place: report.place }),
    ...(report.immediateActions === undefined ? {} : { immediateActions: report.immediateActions }),
    ...(report.victims === undefined ? {} : { victims: [...report.victims] }),
    ...(report.severity === undefined ? {} : { severity: report.severity }),
  };
}

const REFUSALS: Record<string, string> = {
  [HSE_ERRORS.occurredTooLongAgo]: 'hse.refused.tooOld',
  [HSE_ERRORS.requestIdTaken]: 'hse.refused.requestIdTaken',
  [HSE_ERRORS.victimNotOnWorksite]: 'hse.refused.victimNotOnWorksite',
  [HSE_ERRORS.occurredInFuture]: 'hse.refused.inFuture',
  [HSE_ERRORS.participantNotOnWorksite]: 'hse.refused.participantNotOnWorksite',
};

/** The keys a refusal is kept under. */
const REFUSED: ReadonlySet<unknown> = new Set([...Object.values(REFUSALS), 'hse.refused.app', 'hse.refused.forbidden', 'hse.refused.other']);

/** `lost`: the request may have reached the API — no answer came back. An error of the app itself never left. */
export type Outcome = { kind: 'retry'; lost: boolean } | { kind: 'session' } | { kind: 'refused'; reason: string };

/**
 * What a failed send means: no answer, a timeout, a server error, a limit —
 * sent again later, **under the same key**; a 401 — kept for the same
 * account; any other refusal — said on the row, never sent again, and a new
 * key only when the person starts again (`requestIdTaken` included: a new key
 * sent on its own could record it twice).
 */
export function outcomeOf(error: unknown, attempts: number): Outcome {
  if (error instanceof NetworkError) {
    return { kind: 'retry', lost: true };
  }
  if (!(error instanceof ApiError)) {
    return attempts + 1 >= LOCAL_ERROR_TRIES ? { kind: 'refused', reason: 'hse.refused.app' } : { kind: 'retry', lost: false };
  }
  if (error.status >= 500 || error.status === 408 || error.status === 429) {
    return { kind: 'retry', lost: true };
  }
  if (error.status === 401) {
    return { kind: 'session' };
  }
  if (error.status === 403) {
    return { kind: 'refused', reason: 'hse.refused.forbidden' };
  }
  const code = error.fields?.map((field) => field.code).find((candidate) => candidate !== undefined && candidate in REFUSALS);
  return { kind: 'refused', reason: code ? REFUSALS[code]! : 'hse.refused.other' };
}
