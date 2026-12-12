import { ApiError, CONTROL_COMMENT_MAX, CONTROL_PHOTOS_MAX, CONTROL_PHOTOS_MIN, ControlResult, isControlCheckBody, type ICreateControlCheck } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';
import { isStorageFull, STORAGE_FULL_NOTE } from '@/shared/api/storage-full';
import { withinAge } from '@/shared/offline/device-store';
import { isDue, settled } from '@/shared/offline/retry';
import { controlError } from '../model/progress';

/** A photo of a check waiting: on the « controls » shelf under its own id, then on the worksite. */
export interface QueuedControlPhoto {
  id: string;
  /** Sent: a retry reuses it. */
  fileId?: string;
}

/**
 * A control made on the site, kept on the phone until the API has it —
 * offline as well. What the request needs, and the line's label to say it:
 * no amount, no one else's data.
 */
export interface QueuedCheck {
  /** Its `clientId`: sent again, the same check comes back. */
  key: string;
  worksiteId: string;
  taskId: string;
  taskLabel: string;
  result: ControlResult;
  comment: string | null;
  photos: QueuedControlPhoto[];
  /** The phone's clock, ISO: the API brings it within bounds, never refuses it. */
  checkedAt: string;
  queuedAt: number;
  attempts: number;
  nextTryAt: number;
  /** How many times the API no longer had its photos: sent again, `LOCAL_ERROR_TRIES` times at most. */
  resent?: number;
  /** A photo left the phone before it was sent: the check waits for the person — the photo is its proof. */
  photoLost?: true;
  /** Refused by the API: the message's key, said on the row, never sent again. */
  refused?: string;
}

export const CONTROL_REFUSALS: ReadonlySet<string> = new Set([STORAGE_FULL_NOTE, ...['notAControl', 'taskHasChildren', 'notYours', 'invalid', 'failed', 'photos', 'app'].map((key) => `controls.errors.${key}`)]);
export const LOCAL_ERROR_TRIES = 5;
const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[A-Za-z0-9-]{1,64}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const FIELDS = new Set(['key', 'worksiteId', 'taskId', 'taskLabel', 'result', 'comment', 'photos', 'checkedAt', 'queuedAt', 'attempts', 'nextTryAt', 'resent', 'photoLost', 'refused']);
const PHOTO_FIELDS = new Set(['id', 'fileId']);
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const only = (value: Record<string, unknown>, fields: ReadonlySet<string>) => Object.keys(value).every((field) => fields.has(field));
const isPhoto = (value: unknown) =>
  isRecord(value) && only(value, PHOTO_FIELDS) && typeof value.id === 'string' && KEY.test(value.id) && (value.fileId === undefined || (typeof value.fileId === 'string' && ID.test(value.fileId)));

/** A value read from the phone, as this app writes it — the route's own rules included: anything else is left out, never sent. */
export function isQueuedCheck(value: unknown): value is QueuedCheck {
  if (!isRecord(value) || !only(value, FIELDS) || !Array.isArray(value.photos) || !value.photos.every(isPhoto)) {
    return false;
  }
  const photos = value.photos as QueuedControlPhoto[];
  return (
    typeof value.worksiteId === 'string' &&
    ID.test(value.worksiteId) &&
    typeof value.taskId === 'string' &&
    ID.test(value.taskId) &&
    typeof value.taskLabel === 'string' &&
    value.taskLabel.length > 0 &&
    value.taskLabel.length <= 500 &&
    typeof value.checkedAt === 'string' &&
    INSTANT.test(value.checkedAt) &&
    new Date(value.checkedAt).toISOString() === value.checkedAt &&
    photos.length >= CONTROL_PHOTOS_MIN &&
    photos.length <= CONTROL_PHOTOS_MAX &&
    (value.comment === null || (typeof value.comment === 'string' && value.comment.length <= CONTROL_COMMENT_MAX)) &&
    // The route's rules, on the body it will be: the photos' own ids stand for their files.
    isControlCheckBody({ result: value.result, comment: value.comment, photoFileIds: photos.map((photo) => photo.id), checkedAt: value.checkedAt, clientId: value.key }) &&
    count(value.queuedAt) &&
    count(value.attempts) &&
    count(value.nextTryAt) &&
    (value.resent === undefined || count(value.resent)) &&
    (value.photoLost === undefined || value.photoLost === true) &&
    (value.refused === undefined || (typeof value.refused === 'string' && CONTROL_REFUSALS.has(value.refused)))
  );
}

export const splitByAge = (queue: readonly QueuedCheck[], now: number) => ({
  fresh: queue.filter((check) => withinAge(check.queuedAt, now)).map((check) => settled(check, now)),
  dropped: queue.filter((check) => !withinAge(check.queuedAt, now)),
});

/** The next to send, in the order they were made: none refused, none waiting, none whose photo is lost. */
export const nextDue = (queue: readonly QueuedCheck[], now: number) => queue.find((check) => check.refused === undefined && !check.photoLost && isDue(check, now));
export const waiting = (queue: readonly QueuedCheck[]) => queue.filter((check) => check.refused === undefined);

export function bodyOf(check: QueuedCheck, photoFileIds: readonly string[]): ICreateControlCheck {
  return { clientId: check.key, result: check.result, comment: check.comment, photoFileIds: [...photoFileIds], checkedAt: check.checkedAt };
}

export type Outcome = { kind: 'retry' } | { kind: 'session' } | { kind: 'resendPhotos' } | { kind: 'restart' } | { kind: 'refused'; reason: string };

/**
 * What a failed send means. No answer, a server error, a limit: later. A 401:
 * kept for the account. The photos refused, or the key another request's —
 * both answered before anything is recorded under the key: the photos go
 * again, or the check under a new key. Any other refusal: said on the row.
 */
export function outcomeOf(error: unknown, attempts: number): Outcome {
  if (error instanceof NetworkError) {
    return { kind: 'retry' };
  }
  if (!(error instanceof ApiError)) {
    return attempts + 1 >= LOCAL_ERROR_TRIES ? { kind: 'refused', reason: 'controls.errors.app' } : { kind: 'retry' };
  }
  if (error.status >= 500 || error.status === 408 || error.status === 429) {
    return { kind: 'retry' };
  }
  if (error.status === 401) {
    return { kind: 'session' };
  }
  if (isStorageFull(error)) {
    return { kind: 'refused', reason: STORAGE_FULL_NOTE };
  }
  const refused = controlError(error);
  return refused === 'photos' ? { kind: 'resendPhotos' } : refused === 'clientIdTaken' ? { kind: 'restart' } : { kind: 'refused', reason: `controls.errors.${refused}` };
}
