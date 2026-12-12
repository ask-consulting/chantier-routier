import { HSE_MANAGE_NEEDS_READ } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** Two profiles of a company cannot share a name: people choose them by it. */
export class ProfileNameTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor(name: string) {
    const message = `A profile named « ${name} » already exists`;
    super(message, [{ field: 'name', code: 'form.errors.profileNameTaken', message }]);
  }
}

/** The administrator's profile holds everything, always: nobody changes or removes it. */
export class AdminProfileLockedException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    super('The administrator profile cannot be changed or deleted');
  }
}

/** A profile somebody holds stays: removing it would silently take their rights away. */
export class ProfileInUseException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor(users: number) {
    super(`This profile is held by ${users} person(s): give them another one first`);
  }
}

/**
 * A profile that corrects safety reports without reading them (docs/36 §2.3).
 * Refused, never completed: reading shows the victims' names and the photos,
 * so whoever writes the profile gives it knowingly.
 */
export class HseManageNeedsReadException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'A profile that manages safety reports must also read them';
    super(message, [{ field: 'permissions', code: HSE_MANAGE_NEEDS_READ, message }]);
  }
}

export class UnknownProfileException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'Every profile must be one of the organization';
    super(message, [{ field: 'accesses', code: 'form.errors.unknownProfile', message }]);
  }
}

export class UnknownWorksiteException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'Every worksite must be one of the organization';
    super(message, [{ field: 'accesses', code: 'form.errors.unknownWorksite', message }]);
  }
}

/**
 * An access that grants something on a worksite but covers none: the person
 * could act nowhere, and nobody would notice until they sign in.
 */
export class AccessWithoutWorksiteException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'An access whose profile works on worksites must cover at least one';
    super(message, [{ field: 'accesses', code: 'form.errors.accessWithoutWorksite', message }]);
  }
}

/** Somebody must always be able to manage accounts. */
export class LastAdministratorException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    super('The organization would be left without an administrator');
  }
}

/** Nobody widens or narrows their own rights — even an administrator. */
export class OwnAccessException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    super('You cannot change your own accesses');
  }
}

/** Only an administrator manages an administrator, or makes somebody one. */
export class AdministratorsOnlyException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    super('Only an administrator may manage an administrator');
  }
}

/**
 * An outside party holds a profile within `EXTERNAL_PERMISSIONS`, on named
 * worksites: never every worksite, never money, people or the company's settings.
 */
export class BeyondExternalBoundaryException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'An outside party holds only an outside profile, on named worksites';
    super(message, [{ field: 'accesses', code: 'access.errors.beyondExternal', message }]);
  }
}

/** A profile one holds is changed by an administrator, not by its holder. */
export class OwnProfileException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    super('A profile you hold is changed by an administrator');
  }
}

/**
 * Re-read, not cached: changing who may do what is refused to an account
 * deactivated a moment ago, whatever the few-second cache of the guard says
 * (docs/09 §6) — as `FreshAccountGuard` does for identity's own routes.
 */
export class CallerNoLongerActiveException extends DomainException {
  readonly kind: DomainErrorKind = 'unauthenticated';

  constructor() {
    super('Account disabled');
  }
}

/**
 * A profile that changes the company — accounts, profiles, its workers,
 * clients, suppliers, fleet or materials — is given on every worksite, by an
 * administrator: on a list of worksites, it would still reach the whole company.
 */
export class CompanyWideProfileException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'This profile changes the company: give it on every worksite';
    super(message, [{ field: 'accesses', code: 'access.errors.companyWideProfile', message }]);
  }
}
