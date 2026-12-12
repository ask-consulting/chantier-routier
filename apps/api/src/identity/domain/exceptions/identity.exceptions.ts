import { CHANGE_PASSWORD_ERRORS } from '@chantia/shared';
import { PasswordRule } from '@chantia/shared/security';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/**
 * Wrong email *or* wrong password — deliberately the same error for both.
 * Distinguishing them turns the login endpoint into an account-enumeration
 * oracle.
 */
export class InvalidCredentialsException extends DomainException {
  readonly kind: DomainErrorKind = 'unauthenticated';

  constructor() {
    super('Invalid email or password');
  }
}

/**
 * Changing one's password, the current one given does not match: an error of
 * the form, on its field — the caller is signed in, and stays so. Never a 401,
 * which on that route says the session itself is over.
 */
export class CurrentPasswordWrongException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'The current password does not match';
    super(message, [{ field: 'currentPassword', code: CHANGE_PASSWORD_ERRORS.currentPasswordWrong, message }]);
  }
}

/** Credentials were valid but the account has been deactivated. */
export class AccountDisabledException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    super('This account has been deactivated');
  }
}

export class EmailAlreadyUsedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor(email: string) {
    super(`An account already exists for ${email}`);
  }
}

/** Refresh token unknown, expired, already rotated, or revoked. */
export class InvalidRefreshTokenException extends DomainException {
  readonly kind: DomainErrorKind = 'unauthenticated';

  constructor() {
    super('Invalid or expired refresh token');
  }
}

/** An admin tried to delete or deactivate their own account. */
export class SelfTargetedActionException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor(action: string) {
    super(`You cannot ${action} your own account`);
  }
}

/** Invitation unknown, already accepted, expired, or for a disabled account. */
export class InvalidInvitationException extends DomainException {
  readonly kind: DomainErrorKind = 'unauthenticated';

  constructor() {
    super('This invitation link is no longer valid');
  }
}

/**
 * An admin acted on an invitation that is no longer pending.
 *
 * `conflict`, not `not-found`: the row exists and the admin can see it in the
 * list — what has changed is its state, most likely because the invitee accepted
 * between the page loading and the button being pressed. The message says which
 * state, because "impossible" without a reason sends somebody to support.
 */
export class InvitationNotPendingException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor(status: string) {
    super(`This invitation is ${status} — only a pending invitation can be resent or cancelled`);
  }
}

/**
 * Self-registration is closed.
 *
 * `not-found` rather than `forbidden`: the route does not exist as far as a
 * caller is concerned, and saying "forbidden" would advertise that sign-up is a
 * thing this deployment could do. The kind carries that decision because the
 * answer *is* the point here — the message is written to read like Nest's own
 * 404 for a route that was never declared.
 */
export class RegistrationClosedException extends DomainException {
  readonly kind: DomainErrorKind = 'not-found';

  constructor() {
    super('Cannot POST /auth/register');
  }
}

/** The demonstration is off, or not written yet: the route answers as if absent. */
export class DemoUnavailableException extends DomainException {
  readonly kind: DomainErrorKind = 'not-found';

  constructor() {
    super('Cannot POST /auth/demo');
  }
}

const PASSWORD_RULE_MESSAGES: Record<PasswordRule, (minLength: number) => string> = {
  [PasswordRule.MIN_LENGTH]: (min) => `Password must be at least ${min} characters long`,
  [PasswordRule.UPPERCASE]: () => 'Password must contain an uppercase letter',
  [PasswordRule.LOWERCASE]: () => 'Password must contain a lowercase letter',
  [PasswordRule.DIGIT]: () => 'Password must contain a digit',
  [PasswordRule.SPECIAL]: () => 'Password must contain a special character',
  [PasswordRule.COMMON]: () =>
    'Password is too common — adding a digit or a symbol to a well-known password is not enough',
  [PasswordRule.CONTEXTUAL]: () =>
    'Password must not contain your name, your email or your organisation name',
};

/**
 * Reports **every** unmet rule at once, in the same `{ field, code, message }`
 * shape the global `ValidationPipe` produces. A form can therefore mark all the
 * failing criteria in one round-trip instead of revealing them one at a time,
 * and the `code` is an i18n key the client translates itself.
 */
export class WeakPasswordException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(violations: PasswordRule[], minLength: number) {
    const errors = violations.map((rule) => ({
      field: 'password',
      code: `form.errors.password.${rule}`,
      message: PASSWORD_RULE_MESSAGES[rule](minLength),
    }));

    super(errors[0]?.message ?? 'Password does not meet the security policy', errors);
  }
}

/** The worker named is not one of the company's — another company's, deleted, or none. */
export class UnknownWorkerException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'Not a worker of the company';
    super(message, [{ field: 'workerId', code: 'users.errors.unknownWorker', message }]);
  }
}

/** A worker has one account at most: this one is linked to another already. */
export class WorkerAlreadyLinkedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This worker already has an account';
    super(message, [{ field: 'workerId', code: 'users.errors.workerLinked', message }]);
  }
}

/** An outside party is invited onto named worksites: it comes with its accesses, never a role. */
export class ExternalWithoutAccessException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'An outside party is invited with its accesses, on named worksites';
    super(message, [{ field: 'accesses', code: 'access.errors.externalWithoutAccess', message }]);
  }
}

/**
 * `worker` has no base profile (PO, 2026-12-11): an account of that role gets
 * only the accesses it is given — invited without any, or moved to it, it would
 * hold nothing. Refused: give it a profile instead.
 */
export class RoleWithoutProfileException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(field: 'accesses' | 'role') {
    const message = 'This role has no base profile: give the account a profile';
    super(message, [{ field, code: 'access.errors.roleWithoutProfile', message }]);
  }
}

/** An outside party has no staff role and no worker record: those are the company's people. */
export class ExternalAccountFieldException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(field: 'role' | 'workerId') {
    const message = 'Not for an outside party';
    super(message, [{ field, code: 'access.errors.notForExternal', message }]);
  }
}

/**
 * The person has an account in another company too: what is theirs — name,
 * email, password — is not one company's to change (docs/02 §3.17).
 */
export class PersonSharedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    // Neutral on purpose: nothing says where else the person works.
    const message = 'Only this person can change their name';
    super(message, [{ field: 'firstName', code: 'users.errors.personShared', message }]);
  }
}

/**
 * The person an invitation was giving a second account to was removed in the
 * meantime: the invitation starts over with a new person. Never answered.
 */
export class PersonGoneException extends Error {
  constructor() {
    super('The person was removed meanwhile');
  }
}

/**
 * The code sent to the invited address is wrong, expired or spent (#126). One
 * answer for all three, and the link stays: ask for a new code.
 */
export class InvalidInvitationCodeException extends DomainException {
  readonly kind: DomainErrorKind = 'unauthenticated';

  constructor() {
    const message = 'This code is wrong or no longer valid: ask for a new one';
    super(message, [{ field: 'code', code: 'invitation.errors.code', message }]);
  }
}

/**
 * Too many wrong codes for this invited address today (#126): neutral. The way
 * out is the next day, or an administrator who clears the count — sending the
 * invitation again does not start it over.
 */
export class TooManyInvitationCodeTriesException extends DomainException {
  readonly kind: DomainErrorKind = 'unauthenticated';

  constructor() {
    const message = 'Too many tries: try again tomorrow, or ask your administrator to clear them';
    super(message, [{ field: 'code', code: 'invitation.errors.tooManyCodeTries', message }]);
  }
}
