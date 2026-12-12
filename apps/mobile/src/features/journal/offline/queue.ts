import { ApiError, saysSomething, JOURNAL_ERRORS, JOURNAL_PHOTOS_MAX, JOURNAL_TEXT_MAX, JournalEntryKind, type ICreateJournalEntry } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';
import { isStorageFull, STORAGE_FULL_NOTE } from '@/shared/api/storage-full';
import { withinAge } from '@/shared/offline/device-store';
import { isDue, settled } from '@/shared/offline/retry';

/** A photo of a note waiting: on the « journal » shelf under its own id, then on the worksite. */
export interface QueuedPhoto {
  id: string;
  /** Sent: a retry reuses it. */
  fileId?: string;
  /** Left the phone before it was sent (iOS emptied its caches): the note waits for the person. */
  lost?: true;
  /** Sent again `LOCAL_ERROR_TRIES` times, never taken by the API: the note waits for the person, as for a lost one. */
  rejected?: true;
}

/**
 * A note of the site journal taken on the phone, kept until the API has it —
 * offline as well. Only what the request needs, and the person's own words:
 * no amount, no one else's data.
 */
export interface QueuedNote {
  /** Its `clientId`: sent again, the same note comes back. */
  key: string;
  worksiteId: string;
  /** The site's day when it was taken: sent later, still that day's page. */
  date: string;
  kind: JournalEntryKind;
  text: string;
  taskId: string | null;
  photos: QueuedPhoto[];
  /** The phone's clock, ISO: the API brings it within bounds, never refuses it. */
  notedAt: string;
  queuedAt: number;
  attempts: number;
  nextTryAt: number;
  /** How many times the API said it no longer had a photo: its photos sent again, `LOCAL_ERROR_TRIES` times at most. */
  resent?: number;
  /** Refused by the API: the message's key, said on the row, never sent again. */
  refused?: string;
}

/** Every refusal a row may carry: a value read from the phone is checked against it. */
export const JOURNAL_REFUSALS: ReadonlySet<string> = new Set([
  STORAGE_FULL_NOTE,
  ...['failed', 'app', 'clientIdTaken', 'notYours', 'inFuture', 'invalid'].map((key) => `journal.errors.${key}`),
]);
/** An error of the app itself is tried this many times, then said. */
export const LOCAL_ERROR_TRIES = 5;

export const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[A-Za-z0-9-]{1,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** `notedAt` as `toISOString` writes it — nothing looser. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const KINDS = new Set<string>(Object.values(JournalEntryKind));
const FIELDS = new Set(['key', 'worksiteId', 'date', 'kind', 'text', 'taskId', 'photos', 'notedAt', 'queuedAt', 'attempts', 'nextTryAt', 'resent', 'refused']);
const PHOTO_FIELDS = new Set(['id', 'fileId', 'lost', 'rejected']);
const key = (value: unknown) => typeof value === 'string' && KEY.test(value);
const id = (value: unknown) => typeof value === 'string' && ID.test(value);
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const only = (value: Record<string, unknown>, fields: ReadonlySet<string>) => Object.keys(value).every((field) => fields.has(field));

function isQueuedPhoto(value: unknown): value is QueuedPhoto {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const photo = value as Record<string, unknown>;
  return only(photo, PHOTO_FIELDS) && key(photo.id) && (photo.fileId === undefined || id(photo.fileId)) && (photo.lost === undefined || photo.lost === true) &&
    (photo.rejected === undefined || photo.rejected === true)
}

/** A value read from the phone, as this app writes it: anything else is left out, never sent. */
export function isQueuedNote(value: unknown): value is QueuedNote {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const note = value as Record<string, unknown>;
  return (
    only(note, FIELDS) &&
    key(note.key) &&
    id(note.worksiteId) &&
    typeof note.date === 'string' &&
    DAY.test(note.date) &&
    typeof note.kind === 'string' &&
    KINDS.has(note.kind) &&
    typeof note.text === 'string' &&
    saysSomething(note.text) &&
    note.text.length <= JOURNAL_TEXT_MAX &&
    (note.taskId === null || id(note.taskId)) &&
    Array.isArray(note.photos) &&
    note.photos.length <= JOURNAL_PHOTOS_MAX &&
    note.photos.every(isQueuedPhoto) &&
    typeof note.notedAt === 'string' &&
    INSTANT.test(note.notedAt) &&
    new Date(note.notedAt).toISOString() === note.notedAt &&
    count(note.queuedAt) &&
    count(note.attempts) &&
    count(note.nextTryAt) &&
    (note.resent === undefined || count(note.resent)) &&
    (note.refused === undefined || (typeof note.refused === 'string' && JOURNAL_REFUSALS.has(note.refused)))
  );
}

/** Past seven days from when it was taken, it is not sent. */
export function splitByAge(queue: readonly QueuedNote[], now: number): { fresh: QueuedNote[]; dropped: QueuedNote[] } {
  const fresh: QueuedNote[] = [];
  const dropped: QueuedNote[] = [];
  for (const note of queue) {
    if (withinAge(note.queuedAt, now)) {
      fresh.push(settled(note, now));
    } else {
      dropped.push(note);
    }
  }
  return { fresh, dropped };
}

/** A photo the note cannot go with: gone from the phone, or never taken by the API. */
export const heldPhoto = (photo: QueuedPhoto) => photo.lost === true || photo.rejected === true;

/** A photo « send without » leaves behind: one held — or, the company's space full, any not sent yet. */
export const leftBehind = (note: QueuedNote, photo: QueuedPhoto) => heldPhoto(photo) || (note.refused === STORAGE_FULL_NOTE && !photo.fileId);

/** Held for the person: a photo left the phone, or the API would not take it. */
export const held = (note: QueuedNote) => note.photos.some(heldPhoto);

/** The next to send, in the order they were taken: none refused, none waiting, none held. */
export const nextDue = (queue: readonly QueuedNote[], now: number) => queue.find((note) => note.refused === undefined && !held(note) && isDue(note, now));

/** Waiting to leave: not refused. */
export const waiting = (queue: readonly QueuedNote[]) => queue.filter((note) => note.refused === undefined);

export function bodyOf(note: QueuedNote, photoFileIds: readonly string[]): ICreateJournalEntry {
  return { clientId: note.key, kind: note.kind, text: note.text, taskId: note.taskId, photoFileIds: [...photoFileIds], notedAt: note.notedAt };
}

/** What went wrong, as a message key — never the API's own words. */
export function journalError(error: ApiError): string {
  if (isStorageFull(error)) {
    return STORAGE_FULL_NOTE;
  }
  const codes = (error.fields ?? []).map((field) => field.code);
  if (error.status === 409 && codes.includes(JOURNAL_ERRORS.clientIdTaken)) {
    return 'journal.errors.clientIdTaken';
  }
  if (error.status === 403 || error.status === 404) {
    return 'journal.errors.notYours';
  }
  if (error.status === 400) {
    return codes.includes(JOURNAL_ERRORS.inFuture) ? 'journal.errors.inFuture' : 'journal.errors.invalid';
  }
  return 'journal.errors.failed';
}

export type Outcome = { kind: 'retry' } | { kind: 'session' } | { kind: 'resendPhotos' } | { kind: 'refused'; reason: string };

/**
 * What a failed send means: no answer, a timeout, a server error, a limit —
 * sent again later; a 401 — kept for the same account; a photo the API no
 * longer has, or holds as another note's — sent again from the phone; any
 * other refusal — said on the row.
 * An error of the app itself would fail the same way each time: tried
 * `LOCAL_ERROR_TRIES` times, then said.
 */
export function outcomeOf(error: unknown, attempts: number): Outcome {
  if (error instanceof NetworkError) {
    return { kind: 'retry' };
  }
  if (!(error instanceof ApiError)) {
    return attempts + 1 >= LOCAL_ERROR_TRIES ? { kind: 'refused', reason: 'journal.errors.app' } : { kind: 'retry' };
  }
  if (error.status >= 500 || error.status === 408 || error.status === 429) {
    return { kind: 'retry' };
  }
  if (error.status === 401) {
    return { kind: 'session' };
  }
  const codes = (error.fields ?? []).map((field) => field.code);
  // A known clientId is answered 200 before the photos are looked at (docs/19,
  // rule 1): a photo taken is another note's file, not this note recorded. Its
  // photos go again from the phone — or wait for the person if gone from it.
  if ((error.status === 400 && codes.includes(JOURNAL_ERRORS.photoGone)) || (error.status === 409 && codes.includes(JOURNAL_ERRORS.photoTaken))) {
    return { kind: 'resendPhotos' };
  }
  return { kind: 'refused', reason: journalError(error) };
}
