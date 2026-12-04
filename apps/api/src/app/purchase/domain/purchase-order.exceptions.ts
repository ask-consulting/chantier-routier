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

/** A line names a material that is neither in the catalog nor one of the company's own. */
export class UnknownOrderMaterialException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(index: number) {
    const message = `Line ${index + 1}: unknown material`;
    super(message, [{ field: `lines.${index}.materialId`, code: 'form.errors.unknownMaterial', message }]);
  }
}

/** Cancelling twice would overwrite who cancelled it, and why. */
export class PurchaseOrderAlreadyCancelledException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    super('This purchase order is already cancelled');
  }
}
