import { DomainErrorKind, DomainException } from '../domain.exception';

/**
 * A change made on a copy read before someone else's: written, it would undo
 * theirs without either knowing. Refused — read it again, then change it.
 */
export class StaleEditException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor(resource: string, field = 'expectedUpdatedAt') {
    const message = `This ${resource} was changed meanwhile: reload it before changing it`;
    super(message, [{ field, code: 'form.errors.stale', message }]);
  }
}

/**
 * For a change the server reads and writes itself, with no copy held by the
 * caller (a deletion): changed by someone else in between, it is read and
 * checked again, then written — once more, not forever. A 409 asking the
 * caller to reload would name a copy they never had.
 */
export async function againIfStale<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof StaleEditException) {
      return work();
    }
    throw error;
  }
}
