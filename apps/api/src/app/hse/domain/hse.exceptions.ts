import { HSE_ERRORS } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** 400: what a report must say, the phone's own rule (`hseEventProblems`), every field at once. */
export class HseEventRefusedException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor(problems: readonly { field: string; code: string }[]) {
    super('This report is refused', problems.map((problem) => ({ ...problem, message: `${problem.field} refused` })));
  }
}

/** 400, field `victims`: a worker not on this worksite at the writing — unknown, or another company's, alike. */
export class VictimNotOnWorksiteException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor() {
    const message = 'A victim is not on this worksite';
    super(message, [{ field: 'victims', code: HSE_ERRORS.victimNotOnWorksite, message }]);
  }
}

/** 409, field `requestId`: the key is another author's, another worksite's, or was used with another content — never that row's id. */
export class HseRequestIdTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    const message = 'This key was used for another report';
    super(message, [{ field: 'requestId', code: HSE_ERRORS.requestIdTaken, message }]);
  }
}

/** 409, `form.errors.stale`: changed since it was read, or cancelled meanwhile — read again. */
export class HseStaleException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    const message = 'This report changed since it was read';
    super(message, [{ field: 'updatedAt', code: HSE_ERRORS.stale, message }]);
  }
}

/** 400, field `reason`: a correction or a cancelling says why (`reasonRequired`, `cancelNeedsReason`), within `params.max` (`reasonTooLong`). */
export class HseReasonRefusedException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor(code: string, params?: { max: number }) {
    const message = 'This reason is refused';
    super(message, [{ field: 'reason', code, message, ...(params ? { params } : {}) }]);
  }
}

/**
 * 400, field `photoIds`, `form.errors.invalid`: a photo unknown, of another
 * worksite or kind, not sent by the caller, attached already — or, in a
 * correction, one of the report's own left out: photos are never taken away.
 */
export class HsePhotosRefusedException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  /** `photoRemoved`: a correction left out a photo already attached — it never takes one off. */
  constructor(code: typeof HSE_ERRORS.invalid | typeof HSE_ERRORS.photoRemoved = HSE_ERRORS.invalid) {
    const message = code === HSE_ERRORS.photoRemoved ? 'A correction never takes a photo off' : 'These photos are refused';
    super(message, [{ field: 'photoIds', code, message }]);
  }
}

/** 409 on an action or a closing: `actionAlreadyDone` and `actionWithdrawn` on `actionId`, `notClosable` and `tooManyActions` (`params.max`) on `eventId`. */
export class HseFollowUpRefusedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor(field: 'actionId' | 'eventId', code: string, params?: { max: number }) {
    const message = 'This report does not take it as it stands';
    super(message, [{ field, code, message, ...(params ? { params } : {}) }]);
  }
}

/** 400, field `date` of `GET …/hse-events/team`: missing or no day (`form.errors.invalid`), or out of `reportDateInRange` (`reportDateOutOfRange`, `params.max`). */
export class HseTeamDateRefusedException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor(code: string, params?: { max: number }) {
    const message = 'This day is refused';
    super(message, [{ field: 'date', code, message, ...(params ? { params } : {}) }]);
  }
}

/** 400: what a safety talk must say, who attended, its sheet — or a page asked wrongly. Every field at once. */
export class SafetyTalkRefusedException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor(problems: readonly { field: string; code: string; params?: { max: number } }[]) {
    super('This safety talk is refused', problems.map((problem) => ({ ...problem, message: `${problem.field} refused` })));
  }
}
