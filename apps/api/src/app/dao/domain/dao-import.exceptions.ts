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

/** A change, or a validation, on a draft still read or failed: 409, nothing changed. */
export class DaoImportNotReadyException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'Only a draft read to its end is changed or validated';
    super(message, [{ field: 'id', code: DAO_IMPORT_ERRORS.notReady, message }]);
  }
}

/** A change, or a validation, on a draft that made its worksite: 409, nothing changed. */
export class DaoImportAlreadyValidatedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This draft made its worksite already';
    super(message, [{ field: 'id', code: DAO_IMPORT_ERRORS.alreadyValidated, message }]);
  }
}

/** Chapters or lines added or taken out: a line's position is its identity. 400, nothing changed. */
export class DaoProposalLinesChangedException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(field: 'sections' | 'items') {
    const message = 'A proposal keeps its chapters and lines: change them, never add nor take one out';
    super(message, [{ field, code: DAO_IMPORT_ERRORS.linesChanged, message }]);
  }
}

/** The proposal sent fails the check of what a draft holds: 400 on the first field refused, its path. */
export class DaoProposalRefusedException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(path: string) {
    const message = 'This value cannot be kept in the proposal';
    super(message, [{ field: path, code: 'form.errors.invalid', message }]);
  }
}
