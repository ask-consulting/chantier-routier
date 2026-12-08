import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** One statement at a time is not signed on a worksite: the next follows it. */
export class MeasurementStatementOpenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'A statement of this worksite is not signed yet';
    super(message, [{ field: 'periodEnd', code: 'form.errors.measurementOpen', message }]);
  }
}

/** A period ends on a real day, after it starts, and not later than tomorrow. */
export class InvalidPeriodEndException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(readonly periodStart: string) {
    const message = `The period starts on ${periodStart}: it ends on that day or later, and not after tomorrow`;
    super(message, [{ field: 'periodEnd', code: 'form.errors.measurementPeriodEnd', message }]);
  }
}

/** The action does not fit where the statement stands: a draft is changed, a submitted one signed. */
export class MeasurementStatusException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor(status: string) {
    const message = `The statement is ${status}: this cannot be done now`;
    super(message, [{ field: 'status', code: 'form.errors.measurementStatus', message }]);
  }
}

/** A line that parts from the proposal, or deducts, says why. */
export class MeasurementNoteRequiredException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(itemNumber: string) {
    const message = `Item ${itemNumber}: a quantity that parts from the proposal, or deducts, says why`;
    super(message, [{ field: 'note', code: 'form.errors.measurementNoteRequired', message }]);
  }
}

/** All statements together never keep less than nothing of an item. */
export class MeasurementBelowZeroException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(itemNumber: string) {
    const message = `Item ${itemNumber}: the statements together would keep less than nothing`;
    super(message, [{ field: 'quantity', code: 'form.errors.measurementBelowZero', message }]);
  }
}

/** An offline signature is recorded by an administrator of the company, nobody else. */
export class OfflineSignatureNotAllowedException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    const message = 'Only an administrator records a signature given outside';
    super(message, [{ field: 'signature', code: 'form.errors.offlineSignatureAdminOnly', message }]);
  }
}

/**
 * Signing is the client's side: the engineer's own account. The company's
 * staff never sign its statements, whatever permission a profile gives them.
 */
export class SignatureNotAllowedException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    const message = 'This account cannot sign the statement';
    super(message, [{ field: 'signature', code: 'form.errors.signatureNotAllowed', message }]);
  }
}

/**
 * A submitted statement goes back to draft by the company — its staff, with
 * measurement:manage — or by the engineer who refuses it. Each by its own
 * way, never the other's.
 */
export class MeasurementReturnNotAllowedException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    const message = 'This account cannot send the statement back this way';
    super(message, [{ field: 'status', code: 'form.errors.measurementReturnNotAllowed', message }]);
  }
}
