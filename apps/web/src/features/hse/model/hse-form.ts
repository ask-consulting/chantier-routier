import {
  ApiError,
  HSE_ERRORS,
  HSE_LIMITS,
  HseEventKind,
  hseEventProblems,
  type HseSeverity,
  type ICancelHseEvent,
  type ICloseHseEvent,
  type ICorrectHseEvent,
  type ICreateHseAction,
  type ICreateHseEvent,
  type IHseEvent,
  type ITellsApart,
} from '@chantia/shared';

/** A worker the report may name: one of the worksite's team, never a free text (docs/36 §5). */
export interface HseTeamMember extends ITellsApart {
  workerId: string;
  name: string;
}

/** What the form holds, as typed. */
export interface HseDraft {
  kind: HseEventKind;
  /** `YYYY-MM-DDTHH:mm`, the site's time, as a `datetime-local` gives it. */
  occurredAt: string;
  place: string;
  description: string;
  victims: readonly string[];
  severity: HseSeverity | null;
  immediateActions: string;
}

/** The field a problem goes under, and its message key under `hse.form.errors`. */
export type HseFormProblem = {
  field: 'occurredAt' | 'place' | 'description' | 'victims' | 'severity' | 'immediateActions' | 'photoIds' | 'reason' | 'text' | 'ownerId' | 'dueOn' | 'form';
  key: string;
};

const blank = (text: string) => (text.trim() === '' ? null : text.trim());

/**
 * The body sent, from the draft: a near miss carries no victim and no severity
 * — not even empty, the API refuses them (`hseEventProblems`). `requestId` is
 * the form's own, kept while it is open: a resend after a cut is one report.
 */
export function hseBody(draft: HseDraft, requestId: string): ICreateHseEvent {
  const at = instantOf(draft.occurredAt);
  const body: ICreateHseEvent = {
    requestId,
    kind: draft.kind,
    occurredAt: Number.isNaN(at.getTime()) ? draft.occurredAt : at.toISOString(),
    place: blank(draft.place),
    description: draft.description.trim(),
    immediateActions: blank(draft.immediateActions),
  };
  if (draft.kind === HseEventKind.ACCIDENT) {
    body.victims = [...draft.victims];
    if (draft.severity !== null) {
      body.severity = draft.severity;
    }
  }
  return body;
}

const SHARED_CODE_KEYS: Record<string, string> = {
  [HSE_ERRORS.victimsRequired]: 'victimsRequired',
  [HSE_ERRORS.victimNotOnWorksite]: 'victimNotOnWorksite',
  [HSE_ERRORS.severityRequired]: 'severityRequired',
  [HSE_ERRORS.occurredInFuture]: 'occurredInFuture',
  [HSE_ERRORS.occurredTooLongAgo]: 'occurredTooLongAgo',
  [HSE_ERRORS.tooManyPhotos]: 'tooManyPhotos',
  [HSE_ERRORS.photoRemoved]: 'photoRemoved',
  [HSE_ERRORS.requestIdTaken]: 'requestIdTaken',
  [HSE_ERRORS.cancelNeedsReason]: 'reasonRequired',
  [HSE_ERRORS.stale]: 'stale',
  [HSE_ERRORS.reasonRequired]: 'reasonRequired',
  [HSE_ERRORS.reasonTooLong]: 'tooLong',
  [HSE_ERRORS.actionAlreadyDone]: 'actionAlreadyDone',
  [HSE_ERRORS.notClosable]: 'notClosable',
  [HSE_ERRORS.ownerNotOnWorksite]: 'ownerNotOnWorksite',
};

/** A refusal's code as a message key; one this screen does not know says the form is wrong, never the raw code. */
export const hseErrorKey = (code: string) => SHARED_CODE_KEYS[code] ?? 'invalid';

/**
 * What the API refused, each with its message key and the field it named
 * (`undefined`: the form as a whole). A 409 is a conflict with what was read:
 * one with a code this screen does not know yet (a future `alreadyCancelled`),
 * or with none, reads as `stale` — read again, then retry — never « a field is
 * not valid », which no field could fix (as the phone, #705).
 */
export function hseRefusals(error: unknown): { field: string | undefined; key: string }[] {
  if (!(error instanceof ApiError)) {
    return [];
  }
  const keyOf = (code: string) => (error.status === 409 && !(code in SHARED_CODE_KEYS) ? 'stale' : hseErrorKey(code));
  const fields = error.fields ?? [];
  if (error.status === 409 && fields.length === 0) {
    return [{ field: undefined, key: 'stale' }];
  }
  return fields.map((field) => ({ field: field.field, key: keyOf(field.code) }));
}

/** What would be refused, said before sending: the lengths here, the rest by shared's `hseEventProblems` — the API's own rule. */
export function hseDraftProblems(draft: HseDraft, now: Date): HseFormProblem[] {
  const problems: HseFormProblem[] = [];
  const description = draft.description.trim();
  if (description === '') {
    problems.push({ field: 'description', key: 'descriptionRequired' });
  } else if (description.length > HSE_LIMITS.descriptionMax) {
    problems.push({ field: 'description', key: 'tooLong' });
  }
  if (draft.place.trim().length > HSE_LIMITS.placeMax) {
    problems.push({ field: 'place', key: 'tooLong' });
  }
  if (draft.immediateActions.trim().length > HSE_LIMITS.immediateActionsMax) {
    problems.push({ field: 'immediateActions', key: 'tooLong' });
  }
  for (const problem of hseEventProblems(hseBody(draft, 'check'), now)) {
    problems.push({ field: problem.field as HseFormProblem['field'], key: hseErrorKey(problem.code) });
  }
  return problems;
}

/** Tunisia is an hour ahead of UTC all year round. */
const TUNIS_AHEAD_MIN = 60;

/** `YYYY-MM-DDTHH:mm` on the site's clock, for a `datetime-local`: now, by default (docs/36 §2) — the time the list shows, wherever the device is set. */
export function siteInputValue(date: Date): string {
  return new Date(date.getTime() + TUNIS_AHEAD_MIN * 60_000).toISOString().slice(0, 16);
}

/** The instant typed in that field; an invalid date while it is empty or half typed. */
export function instantOf(value: string): Date {
  return new Date(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value) ? `${value}+01:00` : NaN);
}

/** Whether the device is on another time than the site's: the field then says whose it is. */
export const awayFromSite = (): boolean => new Date().getTimezoneOffset() !== -TUNIS_AHEAD_MIN;

/**
 * The limit a report's problem speaks of, as its own words say it: the hurt
 * up to `victimsMax`, the photos up to `photosMax` — never one `max` for all,
 * never a figure written in the words (the phone's guard compares them).
 */
export function problemLimit(key: string): { max: number } {
  return { max: key === 'tooManyPhotos' ? HSE_LIMITS.photosMax : HSE_LIMITS.victimsMax };
}

/** A name typed by somebody, inside a sentence of the other script: isolated, so it cannot turn the sentence around. */
export const isolate = (text: string): string => `\u2068${text}\u2069`;

/**
 * Whether a report can be corrected from this screen: a correction sends the
 * whole report again (`PUT`), so it must have been read whole — the victims
 * and the photos (`hse:read`), its text (not anonymised) — and not cancelled.
 * Read in part, a correction would take off what was withheld.
 */
export const correctable = (event: IHseEvent): boolean =>
  event.cancelled === null && event.victims !== null && event.photos !== null && event.description !== null;

/** The report as the form holds it, to be corrected. */
export function draftOf(event: IHseEvent): HseDraft {
  return {
    kind: event.kind,
    occurredAt: siteInputValue(new Date(event.occurredAt)),
    place: event.place ?? '',
    description: event.description ?? '',
    victims: (event.victims ?? []).map((victim) => victim.workerId),
    severity: event.severity,
    immediateActions: event.immediateActions ?? '',
  };
}

/** The workers a correction may name: the team read, and the report's own victims — an accident of last week names who is not on today's roll call. */
export function correctionTeam(team: readonly HseTeamMember[] | null, event: IHseEvent): HseTeamMember[] {
  const named = (event.victims ?? []).filter((victim) => !(team ?? []).some((member) => member.workerId === victim.workerId));
  return [...(team ?? []), ...named];
}

/**
 * The correction's body: the whole report again, with its task and its photos
 * as read — a correction never takes one off — why, and the `updatedAt` read
 * (another change in between: 409 `stale`).
 */
export function correctionBody(draft: HseDraft, event: IHseEvent, reason: string): ICorrectHseEvent {
  const { requestId: _unused, ...body } = hseBody(draft, '');
  void _unused;
  return { ...body, taskId: event.taskId, photoIds: (event.photos ?? []).map((photo) => photo.id), reason: reason.trim(), updatedAt: event.updatedAt };
}

/** A reason, required, as the API bounds it: for a correction and for cancelling. */
export function reasonProblems(reason: string): HseFormProblem[] {
  const trimmed = reason.trim();
  if (trimmed === '') {
    return [{ field: 'reason', key: 'reasonRequired' }];
  }
  return trimmed.length > HSE_LIMITS.reasonMax ? [{ field: 'reason', key: 'tooLong' }] : [];
}

/**
 * What a correction would have refused: the report's rules, on the clock of
 * its reporting (`reportedAt`, docs/36 §7) — a report corrected ten days on
 * is not too old — and a reason.
 */
export const correctionProblems = (draft: HseDraft, event: IHseEvent, reason: string): HseFormProblem[] => [
  ...hseDraftProblems(draft, new Date(event.reportedAt)),
  ...reasonProblems(reason),
];

export const cancelBody = (reason: string): ICancelHseEvent => ({ reason: reason.trim() });

/** An action decided after a report, as typed: the owner's id only while the form is open, never kept (`IHseOwner`). */
export interface HseActionDraft {
  text: string;
  /** `''`: nobody yet. */
  ownerId: string;
  /** `YYYY-MM-DD`, or `''`: no date. */
  dueOn: string;
}

/** What would be refused: the text, required and bounded as the API bounds it. */
export function actionProblems(draft: HseActionDraft): HseFormProblem[] {
  const text = draft.text.trim();
  if (text === '') {
    return [{ field: 'text', key: 'actionTextRequired' }];
  }
  return text.length > HSE_LIMITS.actionTextMax ? [{ field: 'text', key: 'tooLong' }] : [];
}

/** `requestId`: the form's own, kept while it is open — a resend after a cut is one action. */
export const actionBody = (draft: HseActionDraft, requestId: string): ICreateHseAction => ({
  requestId,
  text: draft.text.trim(),
  ownerId: draft.ownerId === '' ? null : draft.ownerId,
  dueOn: draft.dueOn === '' ? null : draft.dueOn,
});

/** Whether a report can be closed with no action (docs/36 §2.2): an accident, not cancelled, no action, not closed yet. */
export const closable = (event: IHseEvent): boolean =>
  event.kind === HseEventKind.ACCIDENT && event.cancelled === null && event.actions.length === 0 && event.closing === null;

/** The closing's reason: required, `actionTextMax` at most. */
export function closeReasonProblems(reason: string): HseFormProblem[] {
  const trimmed = reason.trim();
  if (trimmed === '') {
    return [{ field: 'reason', key: 'reasonRequired' }];
  }
  return trimmed.length > HSE_LIMITS.actionTextMax ? [{ field: 'reason', key: 'tooLong' }] : [];
}

export const closeBody = (reason: string): ICloseHseEvent => ({ reason: reason.trim() });
