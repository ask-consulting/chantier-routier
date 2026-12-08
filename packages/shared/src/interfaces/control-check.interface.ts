import { ControlResult } from '../enums/control.enums';

/*
 * The controls of a worksite's tasks, on the site, with photos (docs/02 §3.6).
 * The routes (API):
 * - POST /worksite-tasks/:id/control-checks   progress:record  ICreateControlCheck → 201 IControlCheck;
 *                                             200 with the same check when its clientId was already recorded
 * - GET  /worksite-tasks/:id/control-checks   worksite:read    → IControlCheck[], newest first, photos with signed links
 * - GET  /worksites/:id/plan                  worksite:read    → each control line carries `lastCheck`,
 *                                             a summary without link; the photos are the history's
 * A task out of reach, or another company's, answers 404.
 *
 * The rules of the POST, in this order:
 * 1. replay: the same clientId, author and task, and the same request (its
 *    digest) give back the same check; another request under that clientId: 409 `clientIdTaken`;
 * 2. a line that is not a control: 400 `notAControl`;
 * 3. the photos: CONTROL_PHOTOS_MIN to CONTROL_PHOTOS_MAX, files sent beforehand
 *    as `control_photo` (images only), to the task's worksite, by the author.
 *    Unknown, purged, or not the author's `control_photo` of this worksite — a
 *    journal photo included: 400 `photoGone`; already on another check: 409 `photoTaken`.
 *    Unclaimed, such a file is purged after 8 days;
 * 4. the comment: required and saying something when refused, CONTROL_COMMENT_MAX at most.
 * `checkedAt` is never refused unless it is not a date: brought within bounds
 * (never after the reception, CONTROL_CHECKED_AT_BACK_DAYS before it at most), and marked `clockAdjusted`.
 *
 * Accepted, the task goes to 100 % in the same transaction; refused, back to
 * 0 % — unless its progress comes from the quantities: then the check alone is
 * recorded. A control line's progress comes from its checks only:
 * PATCH /worksite-tasks/:id/progress on one answers 400 `controlByCheck`.
 * A check is never changed: a new one is added, the latest holds — a latest
 * refusal raises `controlRefused` in the figures (GET /worksites/:id/figures).
 */

/** A photo of a check, with a short-lived signed link: read again for a fresh one. */
export interface IControlCheckPhoto {
  fileId: string;
  url: string;
  expiresAt: string;
}

/** A check, as the history gives it. */
export interface IControlCheck {
  id: string;
  taskId: string;
  result: ControlResult;
  comment: string | null;
  photos: IControlCheckPhoto[];
  checkedById: string;
  /** Their name as it read when they checked. */
  checkedByLabel: string;
  /** The phone's time, brought within bounds. */
  checkedAt: string;
  /** `checkedAt` was brought within bounds: the phone's clock was wrong. */
  clockAdjusted: boolean;
  /** The server's time: it alone is authoritative. */
  receivedAt: string;
}

/** The latest check of a control line, as the planning shows it: no link, the count of photos. */
export interface ILastControlCheck {
  result: ControlResult;
  checkedAt: string;
  checkedByLabel: string;
  comment: string | null;
  photoCount: number;
  clockAdjusted: boolean;
}

export interface ICreateControlCheck {
  result: ControlResult;
  /** Required when refused, saying something; CONTROL_COMMENT_MAX at most. */
  comment: string | null;
  /** CONTROL_PHOTOS_MIN to CONTROL_PHOTOS_MAX files sent as `control_photo`: a photo is the proof. */
  photoFileIds: string[];
  /** ISO 8601, the phone's time. */
  checkedAt: string;
  /** Chosen when the check is taken: sent again after a cut, it gives back the same check. */
  clientId: string;
}

/** The codes of the checks' refusals: a message key each, read by the screens. */
export const CONTROL_ERRORS = {
  /** 400; `field` names what. */
  invalid: 'form.errors.invalid',
  /** 400: the line is not a control. */
  notAControl: 'controls.errors.notAControl',
  /** 400: a photo unknown, not the author's, of another worksite, or purged. */
  photoGone: 'controls.errors.photoGone',
  /** 409: a photo already on another check or note. */
  photoTaken: 'controls.errors.photoTaken',
  /** 409: the clientId was used for another request. */
  clientIdTaken: 'controls.errors.clientIdTaken',
} as const;
