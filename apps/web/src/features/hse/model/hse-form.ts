import { HSE_ERRORS, HSE_LIMITS, HseEventKind, hseEventProblems, type HseSeverity, type ICreateHseEvent } from '@chantia/shared';

/** A worker the report may name: one of the worksite's team, never a free text (docs/36 §5). */
export interface HseTeamMember {
  workerId: string;
  name: string;
}

/** What the form holds, as typed. */
export interface HseDraft {
  kind: HseEventKind;
  /** `YYYY-MM-DDTHH:mm`, the browser's own time, as a `datetime-local` gives it. */
  occurredAt: string;
  place: string;
  description: string;
  victims: readonly string[];
  severity: HseSeverity | null;
  immediateActions: string;
}

/** The field a problem goes under, and its message key under `hse.form.errors`. */
export type HseFormProblem = { field: 'occurredAt' | 'place' | 'description' | 'victims' | 'severity' | 'immediateActions' | 'photoIds' | 'form'; key: string };

const blank = (text: string) => (text.trim() === '' ? null : text.trim());

/**
 * The body sent, from the draft: a near miss carries no victim and no severity
 * — not even empty, the API refuses them (`hseEventProblems`). `requestId` is
 * the form's own, kept while it is open: a resend after a cut is one report.
 */
export function hseBody(draft: HseDraft, requestId: string): ICreateHseEvent {
  const at = new Date(draft.occurredAt);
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
  [HSE_ERRORS.requestIdTaken]: 'requestIdTaken',
};

/** A refusal's code as a message key; one this screen does not know says the form is wrong, never the raw code. */
export const hseErrorKey = (code: string) => SHARED_CODE_KEYS[code] ?? 'invalid';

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

/** `YYYY-MM-DDTHH:mm` in the browser's time, for a `datetime-local`: now, by default (docs/36 §2). */
export function localInputValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** A name typed by somebody, inside a sentence of the other script: isolated, so it cannot turn the sentence around. */
export const isolate = (text: string): string => `\u2068${text}\u2069`;
