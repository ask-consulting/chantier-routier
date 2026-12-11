import { PAYROLL_ERRORS } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/**
 * 400: the month and the file disagree (docs/21) — another way asked for a
 * worker paid by the month, the month for one who is not, a raise on their
 * assignment, or a basis changed while assigned another way.
 */
export class MonthlyWorkerModeException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(field: 'payMode' | 'pay.payBasis' = 'payMode') {
    const message = 'A worker paid by the month is paid by the month everywhere, and only they are';
    super(message, [{ field, code: PAYROLL_ERRORS.monthlyWorkerMode, message }]);
  }
}
