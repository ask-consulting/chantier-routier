import { Inject, Logger } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import {
  REFRESH_TOKEN_REPOSITORY_PORT,
  RefreshTokenRepositoryPort,
} from '../../domain/ports/refresh-token-repository.port';
import { TOKEN_ISSUER_PORT, TokenIssuerPort } from '../../domain/ports/token-issuer.port';
import {
  USER_REPOSITORY_PORT,
  UserRepositoryPort,
} from '../../domain/ports/user-repository.port';
import { InvalidRefreshTokenException } from '../../domain/exceptions/identity.exceptions';
import { revokeAllSessionsOfPerson } from '../services/revoke-person-sessions';
import { IssuedSession, SessionIssuer } from '../services/session-issuer.service';
import { RefreshSessionCommand } from './refresh-session.command';

/**
 * Rotating refresh: every refresh mints a new token and kills the old one, so a
 * stolen token is usable at most once.
 *
 * Presenting an *already rotated* token is the tell-tale of a theft — the
 * legitimate client would have moved on to the replacement. Since we cannot know
 * which of the two parties is the thief, the whole family is revoked and both
 * are forced to log in again.
 *
 * Only a token *rotated* (it has a successor) is that mark, and only past
 * `ROTATION_GRACE_MS` — two tabs renewing together are not a theft. A token
 * revoked for any other reason (signed out, ended from « Mes appareils », a new
 * password) is merely over: a 401, and nothing else ends.
 */
@CommandHandler(RefreshSessionCommand)
export class RefreshSessionHandler implements ICommandHandler<RefreshSessionCommand> {
  private readonly logger = new Logger(RefreshSessionHandler.name);

  constructor(
    @Inject(REFRESH_TOKEN_REPOSITORY_PORT)
    private readonly refreshTokens: RefreshTokenRepositoryPort,
    @Inject(USER_REPOSITORY_PORT)
    private readonly users: UserRepositoryPort,
    @Inject(TOKEN_ISSUER_PORT)
    private readonly tokenIssuer: TokenIssuerPort,
    private readonly sessionIssuer: SessionIssuer,
  ) {}

  async execute(command: RefreshSessionCommand): Promise<IssuedSession> {
    const tokenHash = this.tokenIssuer.hashToken(command.refreshToken);

    const stored = await this.refreshTokens.findByTokenHash(tokenHash);
    if (!stored) {
      throw new InvalidRefreshTokenException();
    }

    // Revoked: over. Revoked because it was rotated, and presented again past
    // the grace: a theft — every session of the person ends.
    if (stored.isRevoked() && !stored.isReplayed()) {
      // Rotated moments ago: a late tab — or a thief who renewed first. Said, by ids only.
      if (stored.replacedBy !== null) {
        this.logger.warn(`Rotated refresh token presented again within the grace: account ${stored.userId}, session ${stored.sessionId}`);
      }
      throw new InvalidRefreshTokenException();
    }
    if (stored.isRevoked()) {
      this.logger.warn(
        `Reuse of a revoked refresh token for user ${stored.userId} — revoking every session of the person`,
      );
      // The person's, in every company: the token may have been switched away.
      await revokeAllSessionsOfPerson(stored.userId, this.users, this.refreshTokens);
      throw new InvalidRefreshTokenException();
    }

    if (stored.isExpired()) {
      throw new InvalidRefreshTokenException();
    }

    const user = await this.users.findById(stored.userId);
    if (!user?.canAuthenticate()) {
      // The account was deleted or deactivated while the session was alive.
      await this.refreshTokens.revokeAllForUser(stored.userId);
      throw new InvalidRefreshTokenException();
    }

    return this.sessionIssuer.issueFor(user, {
      userAgent: command.userAgent,
      rotating: stored,
    });
  }
}
