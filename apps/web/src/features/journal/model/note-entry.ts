import { ApiError, JOURNAL_ERRORS } from '@chantia/shared';
import { isStorageFull } from '@/shared/api/storage-full';

/** What went wrong with a note, as a message key under `journalNote.errors` — never the API's own words. */
export function noteError(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return 'network';
  }
  // Refused on a photo, before what cites it is sent: nothing is recorded under this key.
  if (isStorageFull(error)) {
    return 'storageFull';
  }
  const codes = (error.fields ?? []).map((field) => field.code);
  if (error.status === 409 && codes.includes(JOURNAL_ERRORS.clientIdTaken)) {
    return 'clientIdTaken';
  }
  // A known key is answered before the photos are looked at (docs/19, rule 1):
  // a photo refused is a file of another note, or one purged — never this note taken.
  if ((error.status === 409 && codes.includes(JOURNAL_ERRORS.photoTaken)) || (error.status === 400 && codes.includes(JOURNAL_ERRORS.photoGone))) {
    return 'photos';
  }
  if (error.status === 403 || error.status === 404) {
    return 'notYours';
  }
  if (error.status === 429) {
    return 'tooMany';
  }
  if (error.status === 400) {
    return codes.includes(JOURNAL_ERRORS.inFuture) ? 'inFuture' : 'invalid';
  }
  return 'failed';
}

/**
 * Refusals that say nothing was taken under this key: the note may start
 * again, under a new one. Never after a lost answer — `network`, `failed`,
 * `tooMany` — after which the note may be there already: only the same note,
 * under the same key, goes again.
 */
export const RESTART_AFTER: ReadonlySet<string> = new Set(['clientIdTaken', 'invalid', 'inFuture', 'notYours']);

/** Why a withdrawal was refused, as a message key under `journalNote.withdrawErrors`. */
export function withdrawError(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return 'failed';
  }
  const codes = (error.fields ?? []).map((field) => field.code);
  if (codes.includes(JOURNAL_ERRORS.dayClosed)) {
    return 'dayClosed';
  }
  if (codes.includes(JOURNAL_ERRORS.alreadyWithdrawn)) {
    return 'alreadyWithdrawn';
  }
  if (error.status === 403 || error.status === 404) {
    return 'notYours';
  }
  return 'failed';
}

/** Why a weather or a closing was refused, as a message key under `journalDay.errors`. */
export function dayError(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return 'failed';
  }
  const codes = (error.fields ?? []).map((field) => field.code);
  if (codes.includes(JOURNAL_ERRORS.weatherChanged)) {
    return 'weatherChanged';
  }
  if (codes.includes(JOURNAL_ERRORS.dayClosed)) {
    return 'dayClosed';
  }
  if (error.status === 403 || error.status === 404) {
    return 'notYours';
  }
  if (error.status === 400) {
    return 'invalid';
  }
  return 'failed';
}
