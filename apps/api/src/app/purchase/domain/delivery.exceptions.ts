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
