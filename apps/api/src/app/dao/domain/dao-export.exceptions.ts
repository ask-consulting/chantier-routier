import { DAO_IMPORT_ERRORS } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** An export of a draft still read, or failed: 409 — only what was read to its end is exported. */
export class DaoExportNotReadyException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'Only a draft read to its end is exported';
    super(message, [{ field: 'id', code: DAO_IMPORT_ERRORS.notReady, message }]);
  }
}
