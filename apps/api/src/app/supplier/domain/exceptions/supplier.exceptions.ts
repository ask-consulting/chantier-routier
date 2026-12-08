import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** A supplier needs a name that is not blank. */
export class InvalidSupplierNameException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'A supplier needs a name';
    super(message, [{ field: 'name', code: 'form.errors.required', message }]);
  }
}

/** Another current supplier of the company already has this matricule fiscal. */
export class SupplierTaxIdTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'Another supplier already has this tax id';
    super(message, [{ field: 'taxId', code: 'form.errors.supplierTaxIdTaken', message }]);
  }
}
