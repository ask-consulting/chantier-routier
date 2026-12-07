import { PAYROLL_ERRORS } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** 400: a month malformed, or not begun yet on the site's clock — there is no pay of it. */
export class InvalidPayrollMonthException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor() {
    super('month must be a month of the calendar, YYYY-MM, begun already', [
      { field: 'month', code: PAYROLL_ERRORS.invalidMonth, message: 'month must be a month of the calendar, YYYY-MM, begun already' },
    ]);
  }
}

/** 404: no day of this worker in the month — or no worker of the caller's company, as nothing. */
export class NoPayStatementException extends DomainException {
  readonly kind: DomainErrorKind = 'not-found';
  constructor() {
    super('No pay of this worker in this month');
  }
}

/** 409, field `month`: not to be closed yet — said why in the message; the screen reads `closable`. */
export class PayrollNotReadyException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor(message: string) {
    super(message, [{ field: 'month', code: PAYROLL_ERRORS.notReady, message }]);
  }
}

/** 409: the month is closed already — never opened again. */
export class PayrollAlreadyClosedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    const message = 'This month is closed already';
    super(message, [{ field: 'month', code: PAYROLL_ERRORS.alreadyClosed, message }]);
  }
}
