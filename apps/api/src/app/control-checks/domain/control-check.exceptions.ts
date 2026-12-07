import { CONTROL_ERRORS, PLAN_EDIT_ERRORS } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** 400 `invalid`, on the field it names. */
export class InvalidControlCheckException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor(field: string, message: string) {
    super(message, [{ field, code: CONTROL_ERRORS.invalid, message }]);
  }
}

/** 400: the line is not a control. */
export class NotAControlException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor() {
    super('The line is not a control', [{ field: 'id', code: CONTROL_ERRORS.notAControl, message: 'The line is not a control' }]);
  }
}

/** 400: a photo unknown, purged, or not the author's control photo of this worksite — send it again. */
export class ControlPhotoGoneException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor() {
    super('A photo is not there', [{ field: 'photoFileIds', code: CONTROL_ERRORS.photoGone, message: 'A photo is not there' }]);
  }
}

/** 409: a photo already on another check. */
export class ControlPhotoTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    super('A photo is another check’s', [{ field: 'photoFileIds', code: CONTROL_ERRORS.photoTaken, message: 'A photo is another check’s' }]);
  }
}

/** 409: the key was used for another check. */
export class ControlClientIdTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    super('That key was used for another check', [{ field: 'clientId', code: CONTROL_ERRORS.clientIdTaken, message: 'That key was used for another check' }]);
  }
}

/** 409: the line has lines under it now — a check sent before they came is not recorded. */
export class ControlOnParentException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    const message = 'The line has lines under it now: a control goes on a lowest line';
    super(message, [{ field: 'taskId', code: PLAN_EDIT_ERRORS.taskHasChildren, message }]);
  }
}
