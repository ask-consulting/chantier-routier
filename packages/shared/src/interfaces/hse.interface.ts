import { HseEventKind, HseSeverity, type HseEventState, type SafetyTalkTopic } from '../enums/hse.enums';
import { plainTextLength } from '../text/plain-text-length';
import type { ITellsApart } from '../text/tell-apart';
import { saysSomething } from '../text/says-something';

/**
 * Safety on the worksite (docs/36): the contract of the API, the web and the
 * phone. **No account id ever goes out** (#614): who reported, cancelled,
 * corrected, owns or did an action is a label read from the directory at
 * reading time — `null` for an account deleted since; the report stays.
 */
export const HSE_LIMITS = {
  placeMax: 120,
  descriptionMax: 2_000,
  immediateActionsMax: 1_000,
  victimsMax: 10,
  photosMax: 6,
  /** `occurredAt` at most this many days before the sending (docs/36 §2): older is refused for good. */
  occurredDaysMax: 7,
  /** The phone warns before sending past this many days (docs/36 §4). */
  occurredWarnDays: 5,
  /**
   * A phone a few minutes ahead must not see « now » refused for good: an
   * `occurredAt` up to this far past the API's clock is taken, and kept as the
   * API's now (`hseOccurredAt`). Beyond it: `occurredInFuture`.
   */
  clockSkewMs: 10 * 60_000,
  reasonMax: 500,
  actionTextMax: 500,
  /** Actions a report holds at most, the withdrawn ones included. */
  actionsMax: 50,
  talkTopicTextMax: 120,
  talkParticipantsMax: 200,
  talkNotesMax: 1_000,
  /** A safety talk's day: the site's, this many days back at most — never ahead of the site's today (`talkDateInRange`). */
  talkDaysMax: 7,
  /** `GET …/safety-talks`: talks a page, by default and at most (`?limit`). */
  talkPageDefault: 50,
  talkPageMax: 100,
} as const;

/**
 * `POST /worksites/:id/hse-events`, under `hse:report`. Replayed with the
 * same `requestId`, by the same author on the same worksite, it gives the same
 * report (`IHseEventCreated`, `replayed: true`). The key is looked up after
 * authentication and the route's permission (`hse:report` on this worksite),
 * and before every business rule (dates, victims, photos). The report given
 * back goes through the reader's filter, as `IHseEventCreated` says.
 * `request_id` is unique per organization in `hse_events`.
 */
export interface ICreateHseEvent {
  /** Chosen by the phone: a resend after a cut makes no duplicate. */
  requestId: string;
  kind: HseEventKind;
  /** ISO instant, said by the foreman: never ahead of the API's clock (`clockSkewMs` aside), at most `occurredDaysMax` days before the sending. */
  occurredAt: string;
  taskId?: string | null;
  place?: string | null;
  /** The facts, not a judgement. */
  description: string;
  /** Workers of the worksite, 1 to `victimsMax`, each once — required on an accident, absent on a near miss. Never a free text. */
  victims?: string[];
  /** Required on an accident, absent on a near miss. */
  severity?: HseSeverity;
  immediateActions?: string | null;
  /** 0 to `photosMax` files of kind `hse_photo`, sent first by the caller, on this worksite, attached nowhere else. */
  photoIds?: string[];
}

/**
 * `PUT …/hse-events/:eventId`, under `hse:manage` and `hse:read`: the whole report again, with why — what it said before stays readable.
 *
 * The two rights go together everywhere below (docs/36 §2.3): a route asks both
 * on the report's worksite, 403 otherwise, and a profile with the first alone is
 * refused (`HSE_MANAGE_NEEDS_READ`).
 *
 * `photoIds`: a correction never takes a photo off. It sends every photo
 * already attached and any new ones, in any order, within `photosMax`; the
 * API keeps the attached ones first and puts the new ones after them. All on
 * field `photoIds`:
 * - one attached left out: 400 `photoRemoved`;
 * - `form.errors.invalid` for one sent twice, one the caller did not send,
 *   one of another worksite or another company, one of another kind than
 *   `hse_photo`, or one already attached elsewhere.
 */
export interface ICorrectHseEvent extends Omit<ICreateHseEvent, 'requestId'> {
  reason: string;
  /** The `updatedAt` read: another change in between gives 409 `form.errors.stale`. */
  updatedAt: string;
}

/** `POST …/hse-events/:eventId/cancel`, under `hse:manage` and `hse:read`: a report is never deleted — cancelled, with why, and kept. */
export interface ICancelHseEvent {
  reason: string;
}

/**
 * `GET …/hse-events/:eventId/photos/:fileId`, under `hse:read` only: a URL that
 * reads the photo for a few minutes. Sent `Cache-Control: no-store`. A photo
 * unknown, of another report, or of a report anonymised since: 404.
 */
export interface IHsePhotoLink {
  id: string;
  url: string;
  expiresAt: string;
}

/** Who did a change to a report, and when. `byLabel` null: the account was deleted. `reason` null without `hse:read`. */
export interface IHseChange {
  at: string;
  byLabel: string | null;
  reason: string | null;
}

export interface IHseAction {
  id: string;
  /** Null without `hse:read` — it may name a person or a care — and once the report is anonymised (docs/36 §7.1). */
  text: string | null;
  dueOn: string | null;
  /** Who takes care of it, as the directory names them; null: nobody, or an account deleted. */
  ownerLabel: string | null;
  doneAt: string | null;
  doneByLabel: string | null;
  /** Decided by mistake and taken back (`IWithdrawHseAction`): kept and readable, never counted (`countedHseActions`). Absent or null: not withdrawn. */
  withdrawn?: IHseChange | null;
}

/**
 * An action decided after a report (docs/36 §2.2), under `hse:manage` and `hse:read`:
 * `POST /worksites/:worksiteId/hse-events/:eventId/actions` — 201, the whole
 * report read again as `IHseEventCreated` (`replayed: false`), `actions` and
 * `state` worked out anew. `ownerId` —
 * an account's id from `IHseOwner` — only names who takes the action: never
 * shown, never kept on the client, never read back; `ownerLabel` is read. An owner outside
 * `GET …/hse-events/owners`: 400 `ownerNotOnWorksite`, field `ownerId`.
 *
 * Idempotent by `requestId`: the same key sent again by the same author on
 * the same report — a resend after an answer lost — gives 200 and the report
 * as kept, `replayed: true`, never a second action, even if the report was
 * closed since. Sent by anyone else, or on another report: 409
 * `requestIdTaken`, field `requestId`, with no id. Looked up after
 * authentication and the route's permissions (both, on this worksite,
 * event of this worksite — else 404), and before every business rule (event
 * state, owner, dates). The report given back goes through the reader's
 * filter, as `IHseEventCreated` says. `request_id` is unique per organization
 * in `hse_actions`, a namespace apart from `hse_events`.
 *
 * `text` and `dueOn`: `hseActionProblems`, read at the creation only — a
 * resend after midnight stays a 200. Past `actionsMax`: 409 `tooManyActions`.
 *
 * Done: `POST …/hse-events/:eventId/actions/:actionId/done`, no body, under
 * both rights — 200, the `IHseEvent`. Sent again by the same person: 200,
 * nothing written; done by someone else: 409 `actionAlreadyDone`; withdrawn:
 * 409 `actionWithdrawn`; an action of another report: 404.
 *
 * On a cancelled report, adding, done, withdrawing and closing: 409 `stale`.
 * None of them changes the report's `updatedAt`.
 */
export interface ICreateHseAction {
  requestId: string;
  text: string;
  ownerId?: string | null;
  dueOn?: string | null;
}

/**
 * Take back an action decided by mistake, with why (docs/36 §2.3), under
 * `hse:manage` and `hse:read`: `POST …/hse-events/:eventId/actions/:actionId/withdraw` — 200,
 * the `IHseEvent`. Never marked done instead: the report would say a measure
 * was taken. Only an action not done: else 409 `actionAlreadyDone`. Sent
 * again by the same person with the same reason: 200, nothing written; any
 * other case: 409 `actionWithdrawn`. `reason` as a closing's.
 */
export interface IWithdrawHseAction {
  reason: string;
}

/**
 * Close an accident with no action, with why (docs/36 §2.2), under
 * `hse:manage` and `hse:read`: `POST /worksites/:worksiteId/hse-events/:eventId/close`.
 * Only an accident without any action that counts (`countedHseActions`), not
 * closed yet: else 409 `notClosable`, field `eventId` — except sent again by
 * the same person with the same reason: 200, nothing written. `reason` is plain text, required
 * (`reasonRequired`), `actionTextMax` at most (`reasonTooLong`, `params.max`).
 * The state stays worked out: such an accident counts as `closed`, until an
 * action added later opens it again.
 */
export interface ICloseHseEvent {
  reason: string;
}

/**
 * Who may take an action: `GET /worksites/:worksiteId/hse-events/owners`,
 * served only under `hse:manage` and `hse:read` on this worksite — the company's active
 * accounts whose access covers it. The name alone, as the directory says it:
 * never an e-mail nor anything else.
 */
export interface IHseOwner {
  /** The account's id: only to name the owner in `ICreateHseAction.ownerId` — never shown, never kept; `ownerLabel` is what is read. */
  id: string;
  label: string;
}

/**
 * Whom an accident may name as hurt: `GET /worksites/:worksiteId/hse-events/team?date=YYYY-MM-DD`.
 *
 * **Why it exists.** A report names its victims among the worksite's
 * workers. The day's roll call (`GET …/attendance/:date`) asks
 * `timesheet:read`: without this route, a profile holding `hse:report`
 * alone could never report an accident. It serves that choice **and
 * nothing else** — never a team list, never a presence, never a source for
 * another screen: one needing workers reads their own route, under their
 * own right.
 *
 * - **Right**: `hse:report` on this worksite, by the grant alone. The base
 *   WORKER profile does not hold it, so it gets 403 by that right — no rule
 *   is written on a profile's name. An outside party's account: 403 too.
 * - **Answers, in this order**: a worksite out of the account's reach, or
 *   another company's, 404; then the right, 403; then `date`, 400.
 * - **Source**: the workers **assigned to the worksite when it is read** —
 *   the same source as the `victimNotOnWorksite` check of a report. An
 *   assignment is deleted for good, with no history: who was assigned on a
 *   past day cannot be told, and nothing here claims it. Not the roll call
 *   either: one assigned but absent is listed, nothing says who was there.
 * - **Content**: `IHseTeamMember[]`, ordered by name — the id and the name,
 *   and no rate, no phone, no presence. The trade is said of two who have
 *   the same name only (`tellApart`), so that the one hurt is the one named;
 *   for the choice alone, never copied into the report. The API builds each
 *   item field by field, never by spreading a row. Served with
 *   `Cache-Control: no-store`.
 * - **`date`**: the site's day — in practice today: the date only bounds
 *   the asking, as a report is bounded (`reportDateInRange`), and picks no
 *   other team. Today, never the accident's day, so correcting an old
 *   accident meets no 400. Missing or not a day, 400 `form.errors.invalid`;
 *   out of range, 400 `reportDateOutOfRange` — both on field `date`.
 * - **A corrector without `hse:report`** (PROVISIONAL, tech lead
 *   2026-12-11): the route stays under `hse:report` alone; such a corrector
 *   is offered only the victims already on the report.
 *
 * A screen keeping it offline adds it to the phone's rights table under
 * `hse:report` on the worksite, like any shelf kept under a right.
 */
export interface IHseTeamMember extends ITellsApart {
  workerId: string;
  name: string;
}

/**
 * The answer to a report's creation. `replayed`: the same `requestId` sent
 * again — the report kept the first time, given back (200 rather than 201),
 * never a second one; a screen says « already recorded » and shows that
 * report, not the draft. A report read back never carries it. The report
 * given back goes through the same filter as a reading: its author without
 * `hse:read` gets the author's view (no victim's name, no photo, no why).
 */
export type IHseEventCreated = IHseEvent & { replayed: boolean };

/**
 * A report as read. Under `hse:read`: everything. Its author without
 * `hse:read` (and with `hse:report` on the worksite at reading time): what
 * they sent, but no victim's name, no photo — their count only — and of a
 * correction or the cancelling the day alone, never why.
 */
export interface IHseEvent {
  id: string;
  worksiteId: string;
  kind: HseEventKind;
  occurredAt: string;
  taskId: string | null;
  place: string | null;
  /** Null once the report is anonymised at the end of its keeping (docs/36 §8), as `place` and `immediateActions`. */
  description: string | null;
  /** Null without `hse:read`. */
  victims: { workerId: string; name: string }[] | null;
  severity: HseSeverity | null;
  immediateActions: string | null;
  /** Null without `hse:read`: a photo may show an injury (docs/36 §5, point 6). */
  photos: { id: string }[] | null;
  /** What the author sees without `hse:read`: « 3 photos ». */
  photoCount: number;
  reportedByLabel: string | null;
  reportedAt: string;
  cancelled: IHseChange | null;
  /** Closed with no action (`ICloseHseEvent`): when, by whom, and why — why under `hse:read` only, as a correction's. */
  closing: IHseChange | null;
  corrections: IHseChange[];
  actions: IHseAction[];
  state: HseEventState;
  /** For a correction: sent back as `ICorrectHseEvent.updatedAt`. */
  updatedAt: string;
}

/**
 * `POST /worksites/:id/safety-talks`, under `hse:report`. Nothing is written
 * to the roll call: it is only read, to offer the day's present. Replayed
 * with the same `requestId`, by the same author on the same worksite, it
 * gives the talk kept, never a second one; any other case: 409
 * `requestIdTaken`, field `requestId`, with no id. The key is looked up after
 * authentication and the route's permission (`hse:report` on this worksite),
 * and before every business rule (date, topic, participants). `request_id` is
 * unique per organization in the talks' table, a namespace of its own.
 */
export interface ICreateSafetyTalk {
  requestId: string;
  /** The site's day, `YYYY-MM-DD`: from `talkDaysMax` days before the site's today to today (`talkDateInRange`); else 400 `talkDateOutOfRange`. */
  date: string;
  topic: { code: SafetyTalkTopic } | { text: string };
  /** Workers of the worksite, 1 to `talkParticipantsMax`, each once — checked again by the API, the phone's list included. */
  participants: string[];
  notes?: string | null;
  /** A photo of the signed sheet, of kind `hse_photo`. */
  photoId?: string | null;
}

/**
 * A safety talk as read: its participants under `timesheet:read` or
 * `hse:read` only — a list of people.
 *
 * `GET /worksites/:worksiteId/safety-talks` (docs/36 §3, §5.7), as the reports:
 * under `hse:read`, every talk of the worksite; under `hse:report` alone, the
 * caller's own (the ones they led) — an erased account loses them; with
 * neither, 403, and 403 to an outside party whatever their profile. A
 * worksite of another company or out of reach: 404. Answers `ISafetyTalkPage`.
 */
export interface ISafetyTalk {
  id: string;
  worksiteId: string;
  date: string;
  /** A free topic's text is emptied by the anonymisation: `null` then — a code stays. */
  topic: { code: SafetyTalkTopic } | { text: string } | null;
  /** Null without `timesheet:read` nor `hse:read` — and empty once anonymised. */
  participants: { workerId: string; name: string }[] | null;
  participantCount: number;
  notes: string | null;
  ledByLabel: string | null;
  /**
   * Whether a photo of its signed sheet is kept: read by
   * `GET …/safety-talks/:talkId/sheet`. Absent without `hse:read`; `false` once
   * anonymised.
   */
  hasSheet?: boolean;
  createdAt: string;
}

/**
 * `GET /worksites/:worksiteId/safety-talks/:talkId/sheet`, under `hse:read`
 * only — who led the talk included: a URL that reads the photo of the signed
 * sheet for a few minutes, as a report's photo. Sent `Cache-Control:
 * no-store`. A talk unknown, of another worksite, without a sheet, or
 * anonymised since: the same 404.
 */
export type ISafetyTalkSheetLink = IHsePhotoLink;

/**
 * A page of a worksite's talks, newest first — by `date`, then `createdAt`,
 * then `id`, all three descending. `?cursor=` (opaque: the previous page's
 * `nextCursor`, never read nor built by a client) and `?limit` from 1 to
 * `talkPageMax`, `talkPageDefault` without it. A cursor unreadable, or a
 * limit out of range: 400 `form.errors.invalid`, field `cursor` or `limit`.
 * `nextCursor` null: nothing more. A page ending inside a day loses nothing
 * of it: the cursor carries the three keys, not the day.
 */
export interface ISafetyTalkPage {
  items: ISafetyTalk[];
  nextCursor: string | null;
}

/**
 * The answer to a talk's creation: 201 and `replayed: false` the first time;
 * the same `requestId` sent again by the same author on the same worksite,
 * 200 and the talk kept, `replayed: true` — never a second one (see
 * `ICreateSafetyTalk`). Its `participants` as the caller reads them.
 */
export type ISafetyTalkCreated = ISafetyTalk & { replayed: boolean };

/** The refusals of the safety routes (docs/36 §6). Words on the clients; none is kept in a column. */
export const HSE_ERRORS = {
  /** 400: a field is wrong (`field` names it). */
  invalid: 'form.errors.invalid',
  /** 400, field `victims`: an accident names 1 to `victimsMax` workers. */
  victimsRequired: 'hse.errors.victimsRequired',
  /** 400, field `victims`: a worker not on this worksite at the writing — an unknown id and another company's give it too. */
  victimNotOnWorksite: 'hse.errors.victimNotOnWorksite',
  /** 400, field `severity`: an accident says how serious it was. */
  severityRequired: 'hse.errors.severityRequired',
  /** 400, field `occurredAt`: ahead of now. */
  occurredInFuture: 'hse.errors.occurredInFuture',
  /** 400, field `occurredAt`: more than `occurredDaysMax` days before the sending — refused for good: resending changes nothing. */
  occurredTooLongAgo: 'hse.errors.occurredTooLongAgo',
  /** 400, field `photoIds`: more than `photosMax`. */
  tooManyPhotos: 'hse.errors.tooManyPhotos',
  /** 400, field `photoIds` of a correction: a photo already attached is missing — a correction never takes one off (`ICorrectHseEvent`). */
  photoRemoved: 'hse.errors.photoRemoved',
  /** 400, field `date` of `GET …/hse-events/team`: before `occurredDaysMax` days back, or after the site's today — `params.max` says how far back (`reportDateInRange`). */
  reportDateOutOfRange: 'hse.errors.reportDateOutOfRange',
  /** 400, field `date`: a safety talk's day before `talkDaysMax` days back, or after the site's today — `params.max` says how far back (`talkDateInRange`). */
  talkDateOutOfRange: 'hse.errors.talkDateOutOfRange',
  /** 400, field `participants`: a worker not on this worksite at the writing. */
  participantNotOnWorksite: 'hse.errors.participantNotOnWorksite',
  /** 400, field `reason`: cancelling says why. */
  cancelNeedsReason: 'hse.errors.cancelNeedsReason',
  /** 400, field `text`: an action says what is to be done. */
  actionTextRequired: 'hse.errors.actionTextRequired',
  /** 400, field `dueOn`: before the site's today — at the creation only. */
  dueInPast: 'hse.errors.dueInPast',
  /** 409, field `eventId`: the report holds `actionsMax` actions already — `params.max`. */
  tooManyActions: 'hse.errors.tooManyActions',
  /** 409, field `actionId`: the action is already done — by someone else, or asked to be withdrawn. */
  actionAlreadyDone: 'hse.errors.actionAlreadyDone',
  /** 409, field `actionId`: the action was withdrawn (`IWithdrawHseAction`). */
  actionWithdrawn: 'hse.errors.actionWithdrawn',
  /** 409, field `eventId`: not an accident without any action that counts, or closed already. */
  notClosable: 'hse.errors.notClosable',
  /** 400, field `ownerId`: not one of `GET …/hse-events/owners`. */
  ownerNotOnWorksite: 'hse.errors.ownerNotOnWorksite',
  /** 400, field `reason`: a correction, a closing or a withdrawal says why (cancelling: `cancelNeedsReason`). */
  reasonRequired: 'hse.errors.reasonRequired',
  /** 400, field `reason`: longer than allowed — `params.max` says how long. */
  reasonTooLong: 'hse.errors.reasonTooLong',
  /** 409, field `requestId`: the key is another author's, or another worksite's — for an action, another report's — never that row's id. */
  requestIdTaken: 'hse.errors.requestIdTaken',
  /** 409: changed in between (`updatedAt`). */
  stale: 'form.errors.stale',
} as const;

export type HseErrorCode = (typeof HSE_ERRORS)[keyof typeof HSE_ERRORS];

const DAY_MS = 86_400_000;

/** A real day written `YYYY-MM-DD`, at midnight UTC; null otherwise — « 2026-02-30 » is not one. */
function utcDay(day: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) {
    return null;
  }
  const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return new Date(time).toISOString().slice(0, 10) === day ? time : null;
}

/**
 * Whether a safety talk's day is one the API takes (docs/36 §3), the same on
 * the screens and the API: from `talkDaysMax` days before `today` — the
 * site's (`siteToday`) — to `today`, both included. A day that is not one is
 * `false` too: the API says it `invalid`, a day out of this range
 * `talkDateOutOfRange`.
 */
export function talkDateInRange(date: string, today: string): boolean {
  return dayWithin(date, today, HSE_LIMITS.talkDaysMax);
}

/**
 * Whether a day is one `GET …/hse-events/team` takes, the same on the
 * screens and the API: from `occurredDaysMax` days before `today` — the
 * site's (`siteToday`) — to `today`, both included, as far back as a report
 * may go. A day that is not one is `false` too: the API says it `invalid`,
 * a day out of this range `reportDateOutOfRange`.
 */
export function reportDateInRange(date: string, today: string): boolean {
  return dayWithin(date, today, HSE_LIMITS.occurredDaysMax);
}

/** `date` from `max` days before `today` to `today`, both real days written `YYYY-MM-DD`. */
function dayWithin(date: string, today: string, max: number): boolean {
  const day = utcDay(date);
  const now = utcDay(today);
  if (day === null || now === null) {
    return false;
  }
  const back = Math.round((now - day) / DAY_MS);
  return back >= 0 && back <= max;
}

/**
 * What the API would refuse in a report, checked before it goes — the phone
 * keeps a report in its queue, and a refusal for good is better said before
 * the sending (docs/36 §4). The worksite's team and the photos' kind are the
 * API's alone. `now`: the clock of the sending — for a correction, the
 * report's `reportedAt`, never the correction's: a report corrected ten days
 * on is not too old, and its `occurredAt` never moves after its reporting.
 */
export function hseEventProblems(event: ICreateHseEvent, now: Date): { field: string; code: HseErrorCode }[] {
  const problems: { field: string; code: HseErrorCode }[] = [];
  const at = Date.parse(event.occurredAt);
  if (Number.isNaN(at)) {
    problems.push({ field: 'occurredAt', code: HSE_ERRORS.invalid });
  } else if (at > now.getTime() + HSE_LIMITS.clockSkewMs) {
    problems.push({ field: 'occurredAt', code: HSE_ERRORS.occurredInFuture });
  } else if (now.getTime() - at > HSE_LIMITS.occurredDaysMax * DAY_MS) {
    problems.push({ field: 'occurredAt', code: HSE_ERRORS.occurredTooLongAgo });
  }
  const victims = event.victims ?? [];
  if (event.kind === HseEventKind.ACCIDENT) {
    if (victims.length === 0 || victims.length > HSE_LIMITS.victimsMax) {
      problems.push({ field: 'victims', code: HSE_ERRORS.victimsRequired });
    } else if (new Set(victims).size !== victims.length) {
      // A worker twice is a wrong body, not a missing victim.
      problems.push({ field: 'victims', code: HSE_ERRORS.invalid });
    }
    if (event.severity === undefined) {
      problems.push({ field: 'severity', code: HSE_ERRORS.severityRequired });
    }
  } else {
    // A near miss hurt nobody: a victim or a severity on one is a wrong body.
    if (event.victims !== undefined) {
      problems.push({ field: 'victims', code: HSE_ERRORS.invalid });
    }
    if (event.severity !== undefined) {
      problems.push({ field: 'severity', code: HSE_ERRORS.invalid });
    }
  }
  if ((event.photoIds?.length ?? 0) > HSE_LIMITS.photosMax) {
    problems.push({ field: 'photoIds', code: HSE_ERRORS.tooManyPhotos });
  }
  return problems;
}

/**
 * What the API would refuse in an action being added (docs/36 §2.3). `today`:
 * the site's (`siteToday`). Who takes it is the API's alone to check.
 */
export function hseActionProblems(action: Pick<ICreateHseAction, 'text' | 'dueOn'>, today: string): { field: 'text' | 'dueOn'; code: HseErrorCode }[] {
  const problems: { field: 'text' | 'dueOn'; code: HseErrorCode }[] = [];
  if (!saysSomething(action.text)) {
    problems.push({ field: 'text', code: HSE_ERRORS.actionTextRequired });
  } else if (plainTextLength(action.text) > HSE_LIMITS.actionTextMax) {
    problems.push({ field: 'text', code: HSE_ERRORS.invalid });
  }
  if (action.dueOn !== null && action.dueOn !== undefined) {
    if (utcDay(action.dueOn) === null) {
      problems.push({ field: 'dueOn', code: HSE_ERRORS.invalid });
    } else if (action.dueOn < today) {
      problems.push({ field: 'dueOn', code: HSE_ERRORS.dueInPast });
    }
  }
  return problems;
}

/** The actions that count — for the state, the closing, and « 2 done of 3 » on every screen: all but the withdrawn ones. */
export const countedHseActions = <A extends Pick<IHseAction, 'withdrawn'>>(event: { actions: readonly A[] }): A[] => event.actions.filter((action) => !action.withdrawn);

/**
 * Whether something is still expected of a report (docs/36 §2.3): the one
 * rule of the API and the screens. Cancelled: nothing. An action not done:
 * open, even if the report was closed before it was added. Every action done:
 * closed. None that counts: a near miss is closed, an accident is open until
 * it is closed with why.
 */
export function hseEventState(event: Pick<IHseEvent, 'kind' | 'cancelled' | 'closing'> & { actions: readonly Pick<IHseAction, 'doneAt' | 'withdrawn'>[] }): HseEventState {
  if (event.cancelled) {
    return 'closed';
  }
  const actions = countedHseActions(event);
  if (actions.length > 0) {
    return actions.every((action) => action.doneAt !== null) ? 'closed' : 'open';
  }
  return event.kind === HseEventKind.ACCIDENT && event.closing === null ? 'open' : 'closed';
}

/** The `occurredAt` the API keeps: a time ahead of its clock, within `clockSkewMs`, becomes its now — never a report dated in the future. */
export function hseOccurredAt(occurredAt: string, now: Date): string {
  const at = Date.parse(occurredAt);
  return new Date(Math.min(at, now.getTime())).toISOString();
}

/** Whether the phone warns before sending: older than `occurredWarnDays`, still taken. */
export const hseEventIsLate = (occurredAt: string, now: Date): boolean => now.getTime() - Date.parse(occurredAt) > HSE_LIMITS.occurredWarnDays * DAY_MS;
