import { EXPENSE_ERRORS, SUBCONTRACT_ERRORS } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

export class InvalidExpenseException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(field: string, message: string) {
    super(message, [{ field, code: 'form.errors.invalid', message }]);
  }
}

/** 400: a contract named on an expense that is not a `subcontracting` payment (docs/35 §5) — before writing, never the CHECK's 500. */
export class ExpenseSubcontractMismatchException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'Only a subcontracting payment pays a contract';
    super(message, [{ field: 'subcontractId', code: SUBCONTRACT_ERRORS.expenseSubcontractMismatch, message }]);
  }
}

/** The key was already used for another entry: the phone must not take it as recorded. */
export class ExpenseClientIdTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This key already names another expense';
    super(message, [{ field: 'clientId', code: 'expenses.errors.clientIdTaken', message }]);
  }
}

/**
 * The receipt — the caller's own, checked before — is already an expense's:
 * that expense looks recorded already. Says nothing of which expense.
 */
export class ExpenseReceiptTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This receipt is already an expense’s';
    super(message, [{ field: 'receiptFileId', code: EXPENSE_ERRORS.receiptTaken, message }]);
  }
}

/** Cancelled once: it stays out of the costs; cancelling again says nothing new. */
export class ExpenseAlreadyCancelledException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This expense is already cancelled';
    super(message, [{ field: 'cancelledAt', code: 'expenses.errors.alreadyCancelled', message }]);
  }
}
