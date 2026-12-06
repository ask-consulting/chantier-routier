import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

export class InvalidExpenseException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(field: string, message: string) {
    super(message, [{ field, code: 'form.errors.invalid', message }]);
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

/** Cancelled once: it stays out of the costs; cancelling again says nothing new. */
export class ExpenseAlreadyCancelledException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This expense is already cancelled';
    super(message, [{ field: 'cancelledAt', code: 'expenses.errors.alreadyCancelled', message }]);
  }
}

/** No receipt, or not one the caller may read: told apart from nothing. */
export class NoExpenseReceiptException extends DomainException {
  readonly kind: DomainErrorKind = 'not-found';

  constructor() {
    super('This expense has no receipt');
  }
}
