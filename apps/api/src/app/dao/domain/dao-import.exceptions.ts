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

/** No room left among the company's drafts: 409, nothing kept — one deleted or validated makes some. */
export class DaoImportDraftsFullException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'The tender drafts of the company take all the room they may';
    super(message, [{ field: 'files', code: DAO_IMPORT_ERRORS.draftsFull, message }]);
  }
}

/** Sending a tender file makes a worksite once validated: its permissions on every worksite, not one. */
export class DaoImportForbiddenException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    super('Sending a tender file needs contract:manage and worksite:manage on every worksite');
  }
}

/** Deleting a draft while it is read: 409, nothing changed. */
export class DaoImportUnderReadingException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'A draft is not deleted while it is read';
    super(message, [{ field: 'id', code: DAO_IMPORT_ERRORS.notReady, message }]);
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

/** A contract is never made with amounts unseen: prices in the proposal want `budget:read` on every worksite. 403, nothing made. */
export class DaoImportPricesNeedBudgetException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    const message = 'This proposal holds prices: validating it needs budget:read on every worksite';
    super(message, [{ field: 'proposal', code: DAO_IMPORT_ERRORS.pricesNeedBudget, message }]);
  }
}

/** A line number twice in the schedule: 409 on `items`, with each group's positions. Nothing made. */
export class DaoImportDuplicateNumberException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor(indexes: number[][]) {
    const message = 'Two lines of the schedule carry the same number';
    super(message, [{ field: 'items', code: DAO_IMPORT_ERRORS.duplicateNumber, message, params: { indexes } }]);
  }
}

/** The validation's key, already used by the company with another body: 409 on `requestId`. */
export class DaoImportRequestIdTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This validation key was already used with another body';
    super(message, [{ field: 'requestId', code: DAO_IMPORT_ERRORS.requestIdTaken, message }]);
  }
}

/** The code asked for the worksite is a current worksite's: 409 on `worksiteCode`. */
export class DaoWorksiteCodeTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'A current worksite already has this code';
    super(message, [{ field: 'worksiteCode', code: 'form.errors.worksiteCodeTaken', message }]);
  }
}
