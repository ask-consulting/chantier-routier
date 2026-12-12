import { ApiError, CONTROL_COMMENT_MAX, CONTROL_ERRORS, CONTROL_PHOTOS_MAX, CONTROL_PHOTOS_MIN, ControlResult, PLAN_EDIT_ERRORS, saysSomething } from '@chantia/shared';
import { savedNothing } from '@/shared/lib/request-id';
import { isStorageFull } from '@/shared/api/storage-full';

/** What is wrong before sending, as a key under `controlCheck.errors`: the API's own rules, said first here. */
export function entryProblem(result: ControlResult | '', comment: string, photos: number): string | null {
  if (!result) {
    return 'result';
  }
  if (photos < CONTROL_PHOTOS_MIN) {
    return 'noPhoto';
  }
  if (photos > CONTROL_PHOTOS_MAX) {
    return 'tooManyPhotos';
  }
  if (result === ControlResult.REFUSED && !saysSomething(comment)) {
    return 'commentRequired';
  }
  return comment.length > CONTROL_COMMENT_MAX ? 'commentTooLong' : null;
}

/** What went wrong with a check, as a key under `controlCheck.errors` — never the API's own words. */
export function checkError(error: unknown): string {
  // No answer, or one that says nothing of the check: it may be recorded.
  if (!(error instanceof ApiError) || (!savedNothing(error) && !isStorageFull(error))) {
    return 'network';
  }
  // Refused on a photo, before what cites it is sent: nothing is recorded under this key.
  if (isStorageFull(error)) {
    return 'storageFull';
  }
  const codes = (error.fields ?? []).map((field) => field.code);
  if (error.status === 409 && codes.includes(CONTROL_ERRORS.clientIdTaken)) {
    return 'clientIdTaken';
  }
  // A key answered first: a photo refused is another check's, or one purged — never this check recorded.
  if ((error.status === 409 && codes.includes(CONTROL_ERRORS.photoTaken)) || (error.status === 400 && codes.includes(CONTROL_ERRORS.photoGone))) {
    return 'photos';
  }
  if (error.status === 400 && codes.includes(CONTROL_ERRORS.notAControl)) {
    return 'notAControl';
  }
  // Lines added under it meanwhile: it is checked through them now.
  if (error.status === 409 && codes.includes(PLAN_EDIT_ERRORS.taskHasChildren)) {
    return 'hasChildren';
  }
  if (error.status === 403 || error.status === 404) {
    return 'notYours';
  }
  if (error.status === 429) {
    return 'tooMany';
  }
  return error.status === 400 ? 'invalid' : 'failed';
}

/**
 * Refusals that say nothing was recorded under this key: the check may start
 * again, under a new one. Never after a lost answer (`network`, `failed`,
 * `tooMany`): the check may be there already — only the same one goes again.
 */
export const RESTART_AFTER: ReadonlySet<string> = new Set(['clientIdTaken', 'invalid', 'notYours']);

/** Refusals of the line itself, not of this check: sent again or anew, the same answer — nothing more to send from here. */
export const FINAL: ReadonlySet<string> = new Set(['notAControl', 'hasChildren']);
