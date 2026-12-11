import { ATTENDANCE_ABSENCE_ERRORS } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** A validated day is locked: only `timesheet:correct` may change it (docs/02 §6). */
export class AttendanceDayLockedException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    super('This day was validated: only a site manager or an admin may correct it');
  }
}

/** Nobody is clocked in for a day that has not come yet. */
export class AttendanceInFutureException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'A day still to come cannot be recorded';
    super(message, [{ field: 'date', code: 'form.errors.attendanceInFuture', message }]);
  }
}

/** The task a day is costed on must be one the worker is assigned to on this worksite. */
export class TaskNotForWorkerException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'This worker is not assigned to that task';
    super(message, [{ field: 'taskId', code: 'form.errors.taskNotForWorker', message }]);
  }
}

/** A day with nobody on the roll call has nothing to validate. */
export class EmptyRollCallException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'Nobody is on this roll call yet: assign workers to the tasks first';
    super(message, [{ field: 'date', code: 'form.errors.emptyRollCall', message }]);
  }
}

/** The roll call is the foreman's: a worker account does not take it. */
export class RollCallNotForWorkersException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    super('The roll call is taken by the foreman, not by a worker account');
  }
}

/** Changing a validated day needs a reason: it is kept with the correction. */
export class CorrectionReasonRequiredException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'This day was validated: say why it is being corrected';
    super(message, [{ field: 'reason', code: 'form.errors.correctionReasonRequired', message }]);
  }
}

/** A whole day of absence sent with `present: true` (docs/21): the day cannot say both. */
export class AbsenceWhilePresentException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'A whole day of absence goes with an absent day only';
    super(message, [{ field: 'absence', code: ATTENDANCE_ABSENCE_ERRORS.whilePresent, message }]);
  }
}
