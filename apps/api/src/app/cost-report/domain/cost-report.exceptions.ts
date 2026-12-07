import { COST_ERRORS } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** 403: an outside party reads no money of a worksite, whatever its profile (docs/20). */
export class OutsidePartyMoneyException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';
  constructor() {
    super('Not for an outside party');
  }
}

/** 404: no task of the caller's company, or out of reach — as nothing. */
export class TaskNotFoundException extends DomainException {
  readonly kind: DomainErrorKind = 'not-found';
  constructor() {
    super('Task not found');
  }
}

/** 409: the task's budget changed since it was read — read it again. */
export class BudgetChangedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    super('The budget changed since it was read', [{ field: 'version', code: COST_ERRORS.budgetChanged, message: 'The budget changed since it was read' }]);
  }
}

/** 400: a budget is entered on a lowest line only — a line with children is their sum. */
export class BudgetOnParentException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor() {
    super('A line with children takes its budget from them', [{ field: 'taskId', code: COST_ERRORS.budgetOnParent, message: 'A line with children takes its budget from them' }]);
  }
}
