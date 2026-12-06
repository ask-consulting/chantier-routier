import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

export class InvalidDeliveryException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(field: string, message: string) {
    super(message, [{ field, code: 'form.errors.invalid', message }]);
  }
}

/** Nothing is received against a cancelled or closed order: nothing more is expected. */
export class DeliveryOnCancelledOrderException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This purchase order is no longer open';
    super(message, [{ field: 'status', code: 'purchases.errors.orderNotOpen', message }]);
  }
}

/** The delivery has no photo of its note, or the file is no longer there. */
export class NoDeliveryNoteException extends DomainException {
  readonly kind: DomainErrorKind = 'not-found';

  constructor() {
    super('This delivery has no photo of its note');
  }
}

/** A client key already used for another delivery: a retry must send the same content. */
export class DeliveryClientIdTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This client key was already used for another delivery';
    super(message, [{ field: 'clientId', code: 'purchases.errors.clientIdTaken', message }]);
  }
}
