import { Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { checkPasswordPolicy } from '@chantia/shared/security';
import { IdentityConfig } from '../../config/identity.config';
import {
  INVITATION_REPOSITORY_PORT,
  InvitationRepositoryPort,
} from '../../domain/ports/invitation-repository.port';
import {
  PASSWORD_HASHER_PORT,
  PasswordHasherPort,
} from '../../domain/ports/password-hasher.port';
import { TOKEN_ISSUER_PORT, TokenIssuerPort } from '../../domain/ports/token-issuer.port';
import {
  USER_REPOSITORY_PORT,
  UserRepositoryPort,
} from '../../domain/ports/user-repository.port';
import {
  AccountDisabledException,
  InvalidInvitationException,
  WeakPasswordException,
} from '../../domain/exceptions/identity.exceptions';
import { checkInvitationCode } from '../services/check-invitation-code';
import { InvitationCodes } from '../services/invitation-code.service';
import { IssuedSession, SessionIssuer } from '../services/session-issuer.service';
import { AcceptInvitationCommand } from './accept-invitation.command';

/**
 * Turns an invitation into a working account, and signs the person straight in.
 *
 * Signing in immediately is deliberate: somebody who has just chosen a password
 * should not be asked to type it again on a login form. It also means the link
 * can only ever be used once in practice, not just in principle.
 */
@CommandHandler(AcceptInvitationCommand)
export class AcceptInvitationHandler implements ICommandHandler<AcceptInvitationCommand> {
  private readonly config: IdentityConfig;

  constructor(
    @Inject(INVITATION_REPOSITORY_PORT)
    private readonly invitations: InvitationRepositoryPort,
    @Inject(USER_REPOSITORY_PORT)
    private readonly users: UserRepositoryPort,
    @Inject(PASSWORD_HASHER_PORT)
    private readonly passwordHasher: PasswordHasherPort,
    @Inject(TOKEN_ISSUER_PORT)
    private readonly tokenIssuer: TokenIssuerPort,
    private readonly sessionIssuer: SessionIssuer,
    configService: ConfigService,
    private readonly codes: InvitationCodes,
  ) {
    this.config = configService.getOrThrow<IdentityConfig>('identity');
  }

  async execute(command: AcceptInvitationCommand): Promise<IssuedSession> {
    const invitation = await this.invitations.findByTokenHash(
      this.tokenIssuer.hashToken(command.token),
    );

    // Unknown, already used and expired are one single answer: distinguishing
    // them would turn the endpoint into an oracle for guessing tokens.
    if (!invitation?.isUsable()) {
      throw new InvalidInvitationException();
    }

    const user = await this.users.findById(invitation.userId);
    if (!user) {
      throw new InvalidInvitationException();
    }
    // The code sent to the invited address (#126): the link alone, which its
    // sender holds too, accepts nothing — and learns nothing, not even that
    // the account was deactivated. Before anything else about the account.
    const codeHash = await checkInvitationCode(this.invitations, this.codes, invitation, user, command.code);
    if (!user.active) {
      throw new AccountDisabledException();
    }

    // The name the person confirmed (#132), trimmed; what they left out or
    // blank stays the one they were invited under.
    const name = {
      firstName: command.name.firstName?.trim() || undefined,
      lastName: command.name.lastName?.trim() || undefined,
    };
    const violations = checkPasswordPolicy(command.password, {
      minLength: this.config.minPasswordLength,
      forbiddenTerms: [user.email, name.firstName ?? user.firstName, name.lastName ?? user.lastName],
    });
    if (violations.length > 0) {
      throw new WeakPasswordException(violations, this.config.minPasswordLength);
    }

    const passwordHash = await this.passwordHasher.hash(command.password);
    // The link is consumed and the password set together, and only if the
    // invitation is still pending at that instant: one cancelled or accepted
    // since it was read above is refused like any unusable link. A refused
    // password, above, leaves the link usable.
    if (
      !(await this.invitations.acceptWithPassword(invitation.id, invitation.tokenHash, user.id, passwordHash, new Date(), codeHash, name))
    ) {
      throw new InvalidInvitationException();
    }
    const activated = await this.users.findById(user.id);
    if (!activated) {
      throw new InvalidInvitationException();
    }

    return this.sessionIssuer.issueFor(activated, { userAgent: command.userAgent });
  }
}
