import { DAO_IMPORT_ERRORS } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

export type DaoImportFileProblem = 'noFile' | 'fileType' | 'tooManyFiles' | 'tooLarge';

/** The upload is refused whole, before anything is kept: 400 on `files`. */
export class DaoImportFileException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(readonly problem: DaoImportFileProblem) {
    const message = `The tender file cannot be sent: ${problem}`;
    super(message, [{ field: 'files', code: DAO_IMPORT_ERRORS[problem], message }]);
  }
}

/** Sending a tender file makes a worksite once validated: its permissions on every worksite, not one. */
export class DaoImportForbiddenException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    super('Sending a tender file needs contract:manage and worksite:manage on every worksite');
  }
}

/** « Relire » a draft that did not fail: 409, nothing changed. */
export class DaoImportNotFailedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'Only a draft whose reading failed is read again';
    super(message, [{ field: 'id', code: DAO_IMPORT_ERRORS.notFailed, message }]);
  }
}

/** « Relire » once too many: 409, nothing changed. */
export class DaoImportReadAgainSpentException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This draft was read again as many times as it may be';
    super(message, [{ field: 'id', code: DAO_IMPORT_ERRORS.readAgainSpent, message }]);
  }
}
