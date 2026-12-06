import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** 403: an outside party reads no money of a worksite, whatever its profile (docs/20). */
export class OutsidePartyMoneyException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';
  constructor() {
    super('Not for an outside party');
  }
}
