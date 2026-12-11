import { HseEventKind, HseSeverity, type HseEventState, type SafetyTalkTopic } from '../enums/hse.enums';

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
  talkTopicTextMax: 120,
  talkParticipantsMax: 200,
  talkNotesMax: 1_000,
  /** A safety talk's day: the site's, this many days back at most. */
  talkDaysMax: 7,
} as const;

/** `POST /worksites/:id/hse-events`, under `hse:report`. Replayed with the same `requestId`, by the same author on the same worksite, it gives the same report. */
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

/** `PUT …/hse-events/:eventId`, under `hse:manage`: the whole report again, with why — what it said before stays readable under `hse:read`. */
export interface ICorrectHseEvent extends Omit<ICreateHseEvent, 'requestId'> {
  reason: string;
  /** The `updatedAt` read: another change in between gives 409 `form.errors.stale`. */
  updatedAt: string;
}

/** `POST …/hse-events/:eventId/cancel`, under `hse:manage`: a report is never deleted — cancelled, with why, and kept. */
export interface ICancelHseEvent {
  reason: string;
}

/** Who did a change to a report, and when. `byLabel` null: the account was deleted. `reason` null without `hse:read`. */
export interface IHseChange {
  at: string;
  byLabel: string | null;
  reason: string | null;
}

export interface IHseAction {
  id: string;
  /** Null once the report is anonymised (docs/36 §7.1). */
  text: string | null;
  dueOn: string | null;
  /** Who takes care of it, as the directory names them; null: nobody, or an account deleted. */
  ownerLabel: string | null;
  doneAt: string | null;
  doneByLabel: string | null;
}

/** An action decided after a report, under `hse:manage`. `ownerId` is sent, never read back: `ownerLabel` is. */
export interface ICreateHseAction {
  text: string;
  ownerId?: string | null;
  dueOn?: string | null;
}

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
  corrections: IHseChange[];
  actions: IHseAction[];
  state: HseEventState;
  /** For a correction: sent back as `ICorrectHseEvent.updatedAt`. */
  updatedAt: string;
}

/** `POST /worksites/:id/safety-talks`, under `hse:report`. Nothing is written to the roll call: it is only read, to offer the day's present. */
export interface ICreateSafetyTalk {
  requestId: string;
  /** The site's day, at most `talkDaysMax` days back. */
  date: string;
  topic: { code: SafetyTalkTopic } | { text: string };
  /** Workers of the worksite, 1 to `talkParticipantsMax`, each once — checked again by the API, the phone's list included. */
  participants: string[];
  notes?: string | null;
  /** A photo of the signed sheet, of kind `hse_photo`. */
  photoId?: string | null;
}

/** A safety talk as read: its participants under `timesheet:read` or `hse:read` only — a list of people. */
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
  createdAt: string;
}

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
  /** 400, field `participants`: a worker not on this worksite at the writing. */
  participantNotOnWorksite: 'hse.errors.participantNotOnWorksite',
  /** 400, field `reason`: cancelling says why. */
  cancelNeedsReason: 'hse.errors.cancelNeedsReason',
  /** 409, field `requestId`: the key is another author's, or another worksite's — never that row's id. */
  requestIdTaken: 'hse.errors.requestIdTaken',
  /** 409: changed in between (`updatedAt`). */
  stale: 'form.errors.stale',
} as const;

export type HseErrorCode = (typeof HSE_ERRORS)[keyof typeof HSE_ERRORS];

const DAY_MS = 86_400_000;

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

/** The `occurredAt` the API keeps: a time ahead of its clock, within `clockSkewMs`, becomes its now — never a report dated in the future. */
export function hseOccurredAt(occurredAt: string, now: Date): string {
  const at = Date.parse(occurredAt);
  return new Date(Math.min(at, now.getTime())).toISOString();
}

/** Whether the phone warns before sending: older than `occurredWarnDays`, still taken. */
export const hseEventIsLate = (occurredAt: string, now: Date): boolean => now.getTime() - Date.parse(occurredAt) > HSE_LIMITS.occurredWarnDays * DAY_MS;
