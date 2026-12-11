import { ACTIVITY_ERRORS } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** 400: a cursor the API did not make. */
export class InvalidActivityCursorException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor() {
    super('cursor is not one this API gave', [{ field: 'cursor', code: ACTIVITY_ERRORS.invalidCursor, message: 'cursor is not one this API gave' }]);
  }
}

/** 400: `limit` not a whole number in 1…`ACTIVITY_PAGE.maxLimit`. */
export class InvalidActivityLimitException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor() {
    super('limit must be a whole number from 1 to the page bound', [{ field: 'limit', code: ACTIVITY_ERRORS.invalid, message: 'limit must be a whole number from 1 to the page bound' }]);
  }
}
