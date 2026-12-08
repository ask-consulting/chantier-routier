import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { InvalidRefreshTokenException } from '../../domain/exceptions/identity.exceptions';
import {
  REFRESH_TOKEN_REPOSITORY_PORT,
  RefreshTokenRepositoryPort,
} from '../../domain/ports/refresh-token-repository.port';
import { TOKEN_ISSUER_PORT, TokenIssuerPort } from '../../domain/ports/token-issuer.port';
import { USER_REPOSITORY_PORT, UserRepositoryPort } from '../../domain/ports/user-repository.port';
import { revokeAllSessionsOfPerson } from '../services/revoke-person-sessions';
import { IssuedSession, SessionIssuer } from '../services/session-issuer.service';
import { SwitchAccountCommand } from './switch-account.command';

/**
 * Moving this device's session to another of the person's accounts (PR 2b).
 *
 * One company at a time per device: the session's refresh token is revoked in
 * the same transaction as the new one is stored. Any account that is not one
 * of the person's usable ones — unknown, another person's, deactivated, not
 * yet joined, the current one — gets the same 404, after the same query.
 */
@CommandHandler(SwitchAccountCommand)
export class SwitchAccountHandler implements ICommandHandler<SwitchAccountCommand> {
  constructor(
    @Inject(USER_REPOSITORY_PORT) private readonly users: UserRepositoryPort,
    @Inject(REFRESH_TOKEN_REPOSITORY_PORT) private readonly refreshTokens: RefreshTokenRepositoryPort,
    @Inject(TOKEN_ISSUER_PORT) private readonly tokenIssuer: TokenIssuerPort,
    private readonly sessionIssuer: SessionIssuer,
  ) {}

  async execute(command: SwitchAccountCommand): Promise<IssuedSession> {
    // This session's own token, still live: another account's, or one already
    // rotated, switches nothing.
    const session = await this.refreshTokens.findByTokenHash(this.tokenIssuer.hashToken(command.refreshToken));
    // A token already replaced, coming back past the grace: what /auth/refresh
    // treats as a theft, so here too — every session of the person ends, in
    // every company. Revoked otherwise (or just now): refused below, nothing more.
    if (session?.isReplayed()) {
      await revokeAllSessionsOfPerson(session.userId, this.users, this.refreshTokens);
      throw new InvalidRefreshTokenException();
    }
    if (!session?.isUsable() || session.userId !== command.accountId) {
      throw new InvalidRefreshTokenException();
    }
    const me = await this.users.findById(command.accountId);
    const target =
      me && command.targetAccountId !== command.accountId
        ? await this.users.openAccountOfPerson(me.personId, command.targetAccountId, new Date())
        : null;
    if (!target) {
      throw new ResourceNotFoundException('Account', command.targetAccountId);
    }
    return this.sessionIssuer.issueFor(target, { userAgent: command.userAgent, replacing: session });
  }
}
