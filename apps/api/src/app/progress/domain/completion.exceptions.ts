import { IDoneChangedParams, PLAN_EDIT_ERRORS, PROGRESS_ERRORS, PROGRESS_REASON_MAX } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** 409, `basedOn`: another event since the one read — nothing written, the client reads again. */
export class DoneChangedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor(params: IDoneChangedParams) {
    const message = 'The task’s box changed since it was read';
    super(message, [{ field: 'basedOn', code: PROGRESS_ERRORS.doneChanged, message, params }]);
  }
}

/** 409: reopening a task that is not done. */
export class NotDoneException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    const message = 'The task is not done';
    super(message, [{ field: 'id', code: PROGRESS_ERRORS.notDone, message }]);
  }
}

/** 409, `clientId`: the key already took another mark. */
export class DoneClientIdTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    const message = 'This clientId already marked something else';
    super(message, [{ field: 'clientId', code: PROGRESS_ERRORS.clientIdTaken, message }]);
  }
}

/** 400, `reason`: empty, blank or too long once trimmed. */
export class ReopenReasonException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor(tooLong: boolean) {
    const message = tooLong ? `A reason holds ${PROGRESS_REASON_MAX} characters at most` : 'A reopening says why';
    super(message, [
      tooLong
        ? { field: 'reason', code: PROGRESS_ERRORS.reasonTooLong, message, params: { max: PROGRESS_REASON_MAX } }
        : { field: 'reason', code: PROGRESS_ERRORS.reasonRequired, message },
    ]);
  }
}

/** What the box refuses on a task, by what the task is (docs/27). */
export class BoxRefusedException extends DomainException {
  readonly kind: DomainErrorKind;
  constructor(refusal: 'completed' | 'children' | 'control' | 'measured') {
    const { kind, code, message } = {
      completed: { kind: 'conflict' as const, code: PLAN_EDIT_ERRORS.worksiteCompleted, message: 'The worksite is completed: its planning no longer changes' },
      children: { kind: 'invalid-input' as const, code: PLAN_EDIT_ERRORS.taskHasChildren, message: 'A line with lines under it takes its progress from them' },
      control: { kind: 'invalid-input' as const, code: PROGRESS_ERRORS.controlByCheck, message: 'A control line takes its progress from its checks' },
      measured: { kind: 'invalid-input' as const, code: PROGRESS_ERRORS.measured, message: 'A measured task takes its progress from its quantities' },
    }[refusal];
    super(message, [{ field: 'id', code, message }]);
    this.kind = kind;
  }
}
