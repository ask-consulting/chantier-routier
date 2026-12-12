import { SUBCONTRACT_ERRORS } from '@chantia/shared';
import { DomainErrorKind, DomainException, FieldError } from '@shared/domain/domain.exception';

type Code = (typeof SUBCONTRACT_ERRORS)[keyof typeof SUBCONTRACT_ERRORS];

const KIND: Partial<Record<Code, DomainErrorKind>> = {
  [SUBCONTRACT_ERRORS.supplierUnknown]: 'not-found',
  [SUBCONTRACT_ERRORS.taskNotLeaf]: 'conflict',
  [SUBCONTRACT_ERRORS.statementChanged]: 'conflict',
  [SUBCONTRACT_ERRORS.amountBelowCertified]: 'conflict',
  [SUBCONTRACT_ERRORS.subcontractInUse]: 'conflict',
  [SUBCONTRACT_ERRORS.requestIdTaken]: 'conflict',
  [SUBCONTRACT_ERRORS.worksiteCompleted]: 'conflict',
  [SUBCONTRACT_ERRORS.stale]: 'conflict',
};

/**
 * One refusal of docs/35 §5, on one field: its status follows its code —
 * 404, 409, or 400 for every rule of what is sent.
 */
export class SubcontractRefusedException extends DomainException {
  readonly kind: DomainErrorKind;

  constructor(field: string, code: Code) {
    const message = `Refused: ${code}`;
    super(message, [{ field, code, message } satisfies FieldError]);
    this.kind = KIND[code] ?? 'invalid-input';
  }
}

/** 400: several rules of what is sent, all said at once. */
export class SubcontractProblemsException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(problems: { field: string; code: Code }[]) {
    super('Refused', problems.map((problem) => ({ ...problem, message: `Refused: ${problem.code}` })));
  }
}
