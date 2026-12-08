import { checkPasswordPolicy } from '@chantia/shared/security';
import { Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { IdentityConfig } from '../../config/identity.config';
import {
  PASSWORD_HASHER_PORT,
  PasswordHasherPort,
} from '../../domain/ports/password-hasher.port';
import {
  REFRESH_TOKEN_REPOSITORY_PORT,
  RefreshTokenRepositoryPort,
} from '../../domain/ports/refresh-token-repository.port';
import {
  USER_REPOSITORY_PORT,
  UserRepositoryPort,
} from '../../domain/ports/user-repository.port';
import {
  CurrentPasswordWrongException,
  InvalidCredentialsException,
  WeakPasswordException,
} from '../../domain/exceptions/identity.exceptions';
import { revokeAllSessionsOfPerson } from '../services/revoke-person-sessions';
import { ChangePasswordCommand } from './change-password.command';

@CommandHandler(ChangePasswordCommand)
export class ChangePasswordHandler implements ICommandHandler<ChangePasswordCommand> {
  private readonly config: IdentityConfig;

  constructor(
    @Inject(USER_REPOSITORY_PORT)
    private readonly users: UserRepositoryPort,
    @Inject(PASSWORD_HASHER_PORT)
    private readonly passwordHasher: PasswordHasherPort,
    @Inject(REFRESH_TOKEN_REPOSITORY_PORT)
    private readonly refreshTokens: RefreshTokenRepositoryPort,
    configService: ConfigService,
  ) {
    this.config = configService.getOrThrow<IdentityConfig>('identity');
  }

  async execute(command: ChangePasswordCommand): Promise<void> {
    const { userId, data } = command;

    const user = await this.users.findById(userId);
    // The caller holds a valid access token, so a missing user means the account
    // was deleted mid-session: a 401, and the client ends the session.
    if (!user) {
      throw new InvalidCredentialsException();
    }

    // Unreachable today, and kept anyway. Every path that issues an access token
    // requires a password — login and refresh both go through
    // `canAuthenticate()`, register and accept-invitation set one first — and
    // `withPasswordHash` cannot take null, so a hash never goes from set back to
    // absent. But the field *is* nullable, so the compiler asks; answering with
    // a non-null assertion would turn a future regression into a crash instead
    // of a 401. Failing closed costs one line.
    if (!user.passwordHash) {
      throw new InvalidCredentialsException();
    }

    // Re-proving the current password is what stops a borrowed session (an
    // unlocked laptop, a stolen access token) from taking over the account.
    // A wrong one is the form's error, on its field: the session stands.
    if (!(await this.passwordHasher.verify(data.currentPassword, user.passwordHash))) {
      throw new CurrentPasswordWrongException();
    }

    // Deactivation is not checked here: `FreshAccountGuard` on the route refuses
    // the request before it reaches this handler. Declarative rather than
    // hand-written, so the next credential route cannot forget it.

    const violations = checkPasswordPolicy(data.newPassword, {
      minLength: this.config.minPasswordLength,
      forbiddenTerms: [user.email, user.firstName, user.lastName],
    });
    if (violations.length > 0) {
      throw new WeakPasswordException(violations, this.config.minPasswordLength);
    }

    const passwordHash = await this.passwordHasher.hash(data.newPassword);
    await this.users.update(user.id, { passwordHash });

    // The usual reason to change a password is that it may be compromised, so
    // every session goes — including this one, and those the same person
    // opened in another company: the password is theirs, not one account's.
    await revokeAllSessionsOfPerson(userId, this.users, this.refreshTokens);
  }
}
