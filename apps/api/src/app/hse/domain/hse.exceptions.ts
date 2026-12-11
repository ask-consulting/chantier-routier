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

/** 409, field `requestId`: the key is another author's, or another worksite's — never that row's id. */
export class HseRequestIdTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    const message = 'This key was used for another report';
    super(message, [{ field: 'requestId', code: HSE_ERRORS.requestIdTaken, message }]);
  }
}
