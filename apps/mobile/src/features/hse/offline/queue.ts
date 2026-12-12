import { ApiError, HSE_ERRORS, HSE_LIMITS, HseEventKind, HseSeverity, type ICreateHseEvent } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';
import { withinAge } from '@/shared/offline/device-store';
import { isDue, settled } from '@/shared/offline/retry';
import { isQueuedTalk, type QueuedTalk } from './talk';

/**
 * A safety report made on site, kept on the phone until the API has it
 * (docs/36 §4): what the request needs, and nothing more — the victims by id
 * only, never a name beside a severity; a screen reads their names in the
 * day's team kept on the phone. Nothing read back is kept. Its photos wait
 * on the phone's « hse » shelf — never in the gallery — and go once sent, with
 * the account, or past seven days (docs/36 §7).
 */
export interface QueuedHsePhoto {
  /** Its name on the shelf. */
  id: string;
  /** Sent as an `hse_photo`: a retry reuses it. */
  fileId?: string;
}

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
  /** 0 to `photosMax`: sent first, each as an `hse_photo`, then the report points at them. */
  photos?: QueuedHsePhoto[];
  /** A photo left the phone before it was sent, or the API refused its file for good: the report waits for the person, never sent without it. */
  photoLost?: true;
  /** How many times the API did not take its photos: sent `LOCAL_ERROR_TRIES` times in all, then refused. */
  resent?: number;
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
const FIELDS = new Set(['key', 'worksiteId', 'kind', 'occurredAt', 'description', 'place', 'immediateActions', 'victims', 'severity', 'photos', 'photoLost', 'resent', 'queuedAt', 'attempts', 'nextTryAt', 'refused', 'answerLost']);
const isPhoto = (value: unknown): value is QueuedHsePhoto => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const photo = value as Record<string, unknown>;
  return Object.keys(photo).every((field) => field === 'id' || field === 'fileId') && id(photo.id) && (photo.fileId === undefined || id(photo.fileId));
};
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
    (report.photos === undefined ||
      (Array.isArray(report.photos) &&
        report.photos.length > 0 &&
        report.photos.length <= HSE_LIMITS.photosMax &&
        report.photos.every(isPhoto) &&
        new Set(report.photos.map((photo: QueuedHsePhoto) => photo.id)).size === report.photos.length)) &&
    (report.photoLost === undefined || report.photoLost === true) &&
    (report.resent === undefined || count(report.resent)) &&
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

/** No space left for the company's files: not the photo's fault, sent again when the person asks. */
const SPACE_FULL = 'form.errors.storageQuotaExceeded';

/** An upload refused for good, for the file itself — its type, its size: the API names its `file` field, whatever the status. */
export const fileRejected = (error: unknown) => error instanceof ApiError && (error.fields ?? []).some((field) => field.field === 'file' && field.code !== SPACE_FULL);

/** A report's photos on the shelf, by name. */
export const photosOf = (queue: readonly Queued[]) => queue.flatMap((item) => (isTalk(item) ? [] : (item.photos ?? []).map((photo) => photo.id)));

/** The next to send, in the order they were made: none refused, none waiting, none whose photo is lost. */
export const nextDue = (queue: readonly Queued[], now: number) =>
  queue.find((item) => item.refused === undefined && (isTalk(item) || !item.photoLost) && isDue(item, now));

/** Waiting to leave: not refused. */
export const waiting = (queue: readonly Queued[]) => queue.filter((report) => report.refused === undefined);

/** The body: what was kept, as it was kept — its photos by the `hse_photo` ids they were sent as. */
export function bodyOf(report: QueuedReport, photoIds: readonly string[] = []): ICreateHseEvent {
  return {
    requestId: report.key,
    kind: report.kind,
    occurredAt: report.occurredAt,
    description: report.description,
    ...(report.place === undefined ? {} : { place: report.place }),
    ...(report.immediateActions === undefined ? {} : { immediateActions: report.immediateActions }),
    ...(report.victims === undefined ? {} : { victims: [...report.victims] }),
    ...(report.severity === undefined ? {} : { severity: report.severity }),
    ...(photoIds.length === 0 ? {} : { photoIds: [...photoIds] }),
  };
}

const REFUSALS: Record<string, string> = {
  [HSE_ERRORS.occurredTooLongAgo]: 'hse.refused.tooOld',
  [HSE_ERRORS.requestIdTaken]: 'hse.refused.requestIdTaken',
  [HSE_ERRORS.victimNotOnWorksite]: 'hse.refused.victimNotOnWorksite',
  [HSE_ERRORS.occurredInFuture]: 'hse.refused.inFuture',
  [HSE_ERRORS.participantNotOnWorksite]: 'hse.refused.participantNotOnWorksite',
  [HSE_ERRORS.talkDateOutOfRange]: 'hse.refused.talkDay',
  [SPACE_FULL]: 'hse.refused.space',
};

/** The keys a refusal is kept under. */
const REFUSED: ReadonlySet<unknown> = new Set([...Object.values(REFUSALS), 'hse.refused.app', 'hse.refused.forbidden', 'hse.refused.other', 'hse.refused.photos']);

/** `lost`: the request may have reached the API — no answer came back. An error of the app itself never left. */
export type Outcome = { kind: 'retry'; lost: boolean } | { kind: 'session' } | { kind: 'refused'; reason: string } | { kind: 'resendPhotos' };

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
  // Its photos not taken (#724: `form.errors.invalid` on `photoIds` — gone, another's, attached elsewhere): sent again from the phone.
  const onPhotos = error.status === 400 ? error.fields?.find((field) => field.field === 'photoIds') : undefined;
  if (onPhotos) {
    return onPhotos.code === HSE_ERRORS.tooManyPhotos ? { kind: 'refused', reason: 'hse.refused.photos' } : { kind: 'resendPhotos' };
  }
  const code = error.fields?.map((field) => field.code).find((candidate) => candidate !== undefined && candidate in REFUSALS);
  return { kind: 'refused', reason: code ? REFUSALS[code]! : 'hse.refused.other' };
}
