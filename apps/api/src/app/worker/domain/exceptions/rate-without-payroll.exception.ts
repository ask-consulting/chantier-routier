import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** Setting a rate is the pay's: `payroll:manage` (docs/21). */
export class RateWithoutPayrollException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    const message = 'Setting a rate needs payroll:manage';
    super(message, [{ field: 'hourlyRate', code: 'form.errors.rateNeedsPayroll', message }]);
  }
}
