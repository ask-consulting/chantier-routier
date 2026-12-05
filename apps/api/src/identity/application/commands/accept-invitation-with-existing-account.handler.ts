import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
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
import { User } from '../../domain/entities/user.entity';
import {
  AccountDisabledException,
  InvalidCredentialsException,
  InvalidInvitationException,
} from '../../domain/exceptions/identity.exceptions';
import { checkInvitationCode } from '../services/check-invitation-code';
import { InvitationCodes } from '../services/invitation-code.service';
import { IssuedSession, SessionIssuer } from '../services/session-issuer.service';
import { AcceptInvitationWithExistingAccountCommand } from './accept-invitation-with-existing-account.command';

/**
 * Joining a second company with the password the person already has (PR 2b).
 *
 * Three things a sign-in guarantees, here too:
 *   - the attempts are counted against the address (the route's limiter keys
 *     on the email sent back, and any address but the invitation's is refused
 *     before a password is looked at);
 *   - every refusal costs one password verification, real or simulated — an
 *     unknown link, another address, a person with no password yet;
 *   - a wrong password spends nothing: the link stays usable.
 * And nothing is written to the person: their password is theirs.
 */
@CommandHandler(AcceptInvitationWithExistingAccountCommand)
export class AcceptInvitationWithExistingAccountHandler
  implements ICommandHandler<AcceptInvitationWithExistingAccountCommand>
{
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
    private readonly codes: InvitationCodes,
  ) {}

  async execute(command: AcceptInvitationWithExistingAccountCommand): Promise<IssuedSession> {
    const invitation = await this.invitations.findByTokenHash(this.tokenIssuer.hashToken(command.token));
    const user = invitation?.isUsable() ? await this.users.findById(invitation.userId) : null;
    // One answer, one cost, for a link that cannot be used: unknown, spent,
    // expired, or another address than its own.
    if (!invitation || !user || User.normalizeEmail(command.email) !== user.email) {
      await this.passwordHasher.simulateVerify();
      throw new InvalidInvitationException();
    }
    // The code sent to the invited address (#126), before the password: the
    // link alone, which its sender holds too, accepts nothing and tells nothing.
    const codeHash = await checkInvitationCode(this.invitations, this.users, this.codes, invitation, user, command.code);
    // A person with no password yet answers exactly as a wrong password does,
    // at the same cost: the inviting company holds this link too, and must not
    // learn from it whether the person signs in elsewhere.
    if (!user.passwordHash) {
      await this.passwordHasher.simulateVerify();
      throw new InvalidCredentialsException();
    }
    if (!(await this.passwordHasher.verify(command.password, user.passwordHash))) {
      // The link is not spent: the person may type it again.
      throw new InvalidCredentialsException();
    }
    // After the password, as at sign-in: only someone who knows it learns this.
    if (!user.active) {
      throw new AccountDisabledException();
    }

    const at = new Date();
    if (!(await this.invitations.joinWithExistingAccount(invitation.id, invitation.tokenHash, user.id, at, codeHash))) {
      throw new InvalidInvitationException();
    }
    // A sign-in, for the person (their time) and for this account (opened next).
    const joined = await this.users.update(user.id, { lastLoginAt: at });

    return this.sessionIssuer.issueFor(joined, { userAgent: command.userAgent });
  }
}
