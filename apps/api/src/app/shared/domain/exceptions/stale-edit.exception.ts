import { DomainErrorKind, DomainException } from '../domain.exception';

/**
 * A change made on a copy read before someone else's: written, it would undo
 * theirs without either knowing. Refused — read it again, then change it.
 */
export class StaleEditException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor(resource: string) {
    const message = `This ${resource} was changed meanwhile: reload it before changing it`;
    super(message, [{ field: 'expectedUpdatedAt', code: 'form.errors.stale', message }]);
  }
}
