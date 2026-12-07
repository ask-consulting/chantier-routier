import { ControlResult } from '../enums/control.enums';
import type { ICreateControlCheck } from '../interfaces/control-check.interface';
import { saysSomething } from '../text/says-something';

/** A check's comment: at most this many characters. */
export const CONTROL_COMMENT_MAX = 500;
/** Photos on one check: at least one — a photo is the proof. */
export const CONTROL_PHOTOS_MIN = 1;
/** Photos on one check, at most. */
export const CONTROL_PHOTOS_MAX = 6;
/** How far before its reception a check's `checkedAt` may be, in days; earlier, it is brought to that bound. */
export const CONTROL_CHECKED_AT_BACK_DAYS = 8;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Whether a body meets the route's own rules — what a phone checks before
 * queuing a check offline. The rules that need the base (the line is a
 * control, the photos are there and free) stay the API's.
 */
export function isControlCheckBody(body: unknown): body is ICreateControlCheck {
  if (!isRecord(body)) {
    return false;
  }
  const { result, comment, photoFileIds, checkedAt, clientId } = body;
  if (result !== ControlResult.ACCEPTED && result !== ControlResult.REFUSED) {
    return false;
  }
  if (comment !== null && (typeof comment !== 'string' || comment.length > CONTROL_COMMENT_MAX)) {
    return false;
  }
  if (result === ControlResult.REFUSED && (comment === null || !saysSomething(comment))) {
    return false;
  }
  if (
    !Array.isArray(photoFileIds) ||
    photoFileIds.length < CONTROL_PHOTOS_MIN ||
    photoFileIds.length > CONTROL_PHOTOS_MAX ||
    !photoFileIds.every((id) => typeof id === 'string' && UUID.test(id)) ||
    new Set(photoFileIds).size !== photoFileIds.length
  ) {
    return false;
  }
  if (typeof checkedAt !== 'string' || Number.isNaN(Date.parse(checkedAt))) {
    return false;
  }
  return typeof clientId === 'string' && UUID.test(clientId);
}
