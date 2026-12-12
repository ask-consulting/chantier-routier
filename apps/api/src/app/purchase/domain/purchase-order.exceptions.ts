import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** An order needs at least one line, each with a quantity above zero and a price not below it. */
export class InvalidPurchaseOrderException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(field: string, message: string) {
    super(message, [{ field, code: 'form.errors.invalid', message }]);
  }
}

/** The supplier named is not one of the company's current suppliers. */
export class UnknownSupplierException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'Unknown supplier';
    super(message, [{ field: 'supplierId', code: 'form.errors.unknownSupplier', message }]);
  }
}

/** A client key already used for another order: a retry must send the same content. */
export class PurchaseOrderClientIdTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This client key was already used for another purchase order';
    super(message, [{ field: 'clientId', code: 'purchases.errors.clientIdTaken', message }]);
  }
}

/** A line names a material that is neither in the catalog nor one of the company's own. */
export class UnknownOrderMaterialException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(index: number) {
    const message = `Line ${index + 1}: unknown material`;
    super(message, [{ field: `lines.${index}.materialId`, code: 'form.errors.unknownMaterial', message }]);
  }
}

/** Cancelled or closed already: ending it again would overwrite who did, and why. */
export class PurchaseOrderAlreadyCancelledException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This purchase order is no longer open';
    super(message, [{ field: 'status', code: 'purchases.errors.orderNotOpen', message }]);
  }
}

/** Something arrived: the order is closed, not cancelled — what came stays on record. */
export class PurchaseOrderDeliveredException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'Partly delivered: close it instead';
    super(message, [{ field: 'status', code: 'purchases.errors.orderDelivered', message }]);
  }
}

/** Nothing arrived: there is nothing to close — cancel it. */
export class PurchaseOrderNotDeliveredException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'Nothing delivered: cancel it instead';
    super(message, [{ field: 'status', code: 'purchases.errors.orderNotDelivered', message }]);
  }
}
