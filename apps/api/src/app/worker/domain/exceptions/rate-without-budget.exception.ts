import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** Setting a rate takes seeing the rates: `budget:read` on every worksite. */
export class RateWithoutBudgetException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    const message = 'Setting a rate needs budget:read on every worksite';
    super(message, [{ field: 'hourlyRate', code: 'form.errors.rateNeedsBudget', message }]);
  }
}
