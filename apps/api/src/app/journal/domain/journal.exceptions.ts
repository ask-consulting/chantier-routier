import { JOURNAL_ERRORS } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** 400 `invalid`, on the field it names. */
export class InvalidJournalInputException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor(field: string, message: string) {
    super(message, [{ field, code: JOURNAL_ERRORS.invalid, message }]);
  }
}

/** 400: a day still to come. */
export class JournalDayInFutureException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor() {
    super('That day is still to come', [{ field: 'date', code: JOURNAL_ERRORS.inFuture, message: 'That day is still to come' }]);
  }
}

/** 409: the day is closed — weather, withdrawal and closing are refused. */
export class JournalDayClosedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    super('The day is closed', [{ field: 'date', code: JOURNAL_ERRORS.dayClosed, message: 'The day is closed' }]);
  }
}

/** 409: the weather changed since the page was read. */
export class JournalWeatherChangedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    super('The weather changed meanwhile', [{ field: 'version', code: JOURNAL_ERRORS.weatherChanged, message: 'The weather changed meanwhile' }]);
  }
}

/** 409. */
export class JournalEntryAlreadyWithdrawnException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    super('The note was withdrawn already', [{ field: 'id', code: JOURNAL_ERRORS.alreadyWithdrawn, message: 'The note was withdrawn already' }]);
  }
}

/** 403: another's note, without `journal:close`. */
export class JournalEntryNotYoursException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';
  constructor() {
    super('Another person’s note', [{ field: 'id', code: JOURNAL_ERRORS.notYours, message: 'Another person’s note' }]);
  }
}

/** 409: the key was used for another note. */
export class JournalClientIdTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    super('That key was used for another note', [{ field: 'clientId', code: JOURNAL_ERRORS.clientIdTaken, message: 'That key was used for another note' }]);
  }
}

/** 409: a photo already on another note. */
export class JournalPhotoTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    super('A photo is another note’s', [{ field: 'photoFileIds', code: JOURNAL_ERRORS.photoTaken, message: 'A photo is another note’s' }]);
  }
}

/** 400: a photo unknown, purged, or not the author's journal photo of this worksite — send it again. */
export class JournalPhotoGoneException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor() {
    super('A photo is not there', [{ field: 'photoFileIds', code: JOURNAL_ERRORS.photoGone, message: 'A photo is not there' }]);
  }
}
