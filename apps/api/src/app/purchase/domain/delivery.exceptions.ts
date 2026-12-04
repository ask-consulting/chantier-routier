import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

export class InvalidDeliveryException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(field: string, message: string) {
    super(message, [{ field, code: 'form.errors.invalid', message }]);
  }
}

/** Nothing is received against a cancelled order: it was never going to come. */
export class DeliveryOnCancelledOrderException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    super('This purchase order is cancelled');
  }
}
