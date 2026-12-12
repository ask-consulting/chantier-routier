import { countedHseActions, hseActionProblems, HSE_ERRORS, HSE_LIMITS, HseEventKind, saysSomething } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { HseEventRefusedException, HseFollowUpRefusedException, HseReasonRefusedException, HseRequestIdTakenException, HseStaleException } from './hse.exceptions';
import type { HseActionRow, HseFollowUp, NewHseAction } from './hse-action.port';
import type { HseEventRow } from './hse.port';

/**
 * What a correction, a cancelling, a closing or a withdrawal must say:
 * something, within `reasonMax` — kept and counted trimmed, as the screens
 * send it.
 */
export function reasonOf(sent: string, missing: string = HSE_ERRORS.reasonRequired): string {
  const reason = sent.trim();
  if (!saysSomething(reason)) {
    throw new HseReasonRefusedException(missing);
  }
  if ([...reason].length > HSE_LIMITS.reasonMax) {
    throw new HseReasonRefusedException(HSE_ERRORS.reasonTooLong, { max: HSE_LIMITS.reasonMax });
  }
  return reason;
}

/*
 * The decisions of docs/36 §2.3, each on the report as it stands under its
 * lock, in the one order: the action is one of this report's, else unknown;
 * the same request taken already, nothing to write (null); a cancelled
 * report, or one anonymised since, 409; then the request's own rules; then what the report allows.
 */

/** Nothing more is written after a cancelled report, nor under one whose words are kept no more: they would outlive it. */
function standing(event: HseEventRow): void {
  if (event.cancelledAt !== null || event.description === null) {
    throw new HseStaleException();
  }
}

function actionOf(event: HseEventRow, actionId: string): HseActionRow {
  const action = event.actions.find((one) => one.id === actionId);
  if (!action) {
    throw new ResourceNotFoundException('HseAction', actionId);
  }
  return action;
}

const withdrawn = (): never => {
  throw new HseFollowUpRefusedException('actionId', HSE_ERRORS.actionWithdrawn);
};
const alreadyDone = (): never => {
  throw new HseFollowUpRefusedException('actionId', HSE_ERRORS.actionAlreadyDone);
};

/** `ownerKnown`: the owner named is one of `GET …/hse-events/owners`, or none is. */
export function decideAdd(event: HseEventRow, action: NewHseAction, byId: string, today: string, ownerKnown: boolean): HseFollowUp | null {
  const kept = event.actions.find((one) => one.requestId === action.requestId);
  if (kept) {
    // The same person, the same words: an answer lost. Anything else under the key is never said kept.
    if (kept.createdById !== byId || kept.text !== action.text || kept.dueOn !== action.dueOn || kept.ownerId !== action.ownerId) {
      throw new HseRequestIdTakenException();
    }
    return null;
  }
  standing(event);
  const problems: { field: string; code: string }[] = hseActionProblems(action, today);
  if (!ownerKnown) {
    problems.push({ field: 'ownerId', code: HSE_ERRORS.ownerNotOnWorksite });
  }
  if (problems.length > 0) {
    throw new HseEventRefusedException(problems);
  }
  if (event.actions.length >= HSE_LIMITS.actionsMax) {
    throw new HseFollowUpRefusedException('eventId', HSE_ERRORS.tooManyActions, { max: HSE_LIMITS.actionsMax });
  }
  return { kind: 'add', action };
}

export function decideDone(event: HseEventRow, actionId: string, byId: string): HseFollowUp | null {
  const action = actionOf(event, actionId);
  if (action.doneAt !== null && action.doneById === byId) {
    return null;
  }
  standing(event);
  if (action.withdrawnAt !== null) {
    return withdrawn();
  }
  return action.doneAt !== null ? alreadyDone() : { kind: 'done', actionId };
}

export function decideWithdraw(event: HseEventRow, actionId: string, sent: string, byId: string): HseFollowUp | null {
  const action = actionOf(event, actionId);
  if (action.withdrawnAt !== null && action.withdrawnById === byId && action.withdrawReason === sent.trim()) {
    return null;
  }
  standing(event);
  const reason = reasonOf(sent);
  if (action.withdrawnAt !== null) {
    return withdrawn();
  }
  return action.doneAt !== null ? alreadyDone() : { kind: 'withdraw', actionId, reason };
}

export function decideClose(event: HseEventRow, sent: string, byId: string): HseFollowUp | null {
  if (event.closing !== null && event.closing.byId === byId && event.closing.reason === sent.trim()) {
    return null;
  }
  standing(event);
  const reason = reasonOf(sent);
  // An action that counts is what closes it, done — a near miss waits for nothing.
  const counted = countedHseActions({ actions: event.actions.map((one) => ({ withdrawn: one.withdrawnAt === null ? null : { at: one.withdrawnAt.toISOString(), byLabel: null, reason: null } })) });
  if (event.kind !== HseEventKind.ACCIDENT || event.closing !== null || counted.length > 0) {
    throw new HseFollowUpRefusedException('eventId', HSE_ERRORS.notClosable);
  }
  return { kind: 'close', reason };
}
