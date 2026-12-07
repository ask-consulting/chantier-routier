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
import { RefreshToken } from '../../domain/entities/refresh-token.entity';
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
 *
 * Within the grace, a token whose successor was never used is renewed again —
 * from that successor, which is revoked in its place: a renewal whose answer
 * never reached the client (a page left mid-way) does not end the session.
 * See `renewWithinGrace` for what it takes. Every refusal is the same 401.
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
    const now = new Date();
    if (stored.isRevoked() && !stored.isReplayed(now)) {
      if (stored.replacedBy !== null && !stored.isExpired(now)) {
        return this.renewWithinGrace(stored, command.userAgent, now);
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

  /**
   * A token rotated less than `ROTATION_GRACE_MS` ago, not expired. Renewed
   * only from its direct successor, and only when that successor is of the
   * same account and session, and still stands — never used, never ended. The
   * new token takes its account and session from the successor, never from the
   * request; the successor is revoked into it only if it still stands at that
   * instant (`replace`): of two at once, one is renewed.
   *
   * A successor used already (rotated on): the mark of a theft, as past the
   * grace — every session of the person ends. Any other case: the same 401.
   */
  private async renewWithinGrace(stored: RefreshToken, userAgent: string | null, now: Date): Promise<IssuedSession> {
    const successor = await this.refreshTokens.findById(stored.replacedBy!);
    // A switch of company keeps the session, not the account: never carried over.
    if (!successor || successor.userId !== stored.userId || successor.sessionId !== stored.sessionId) {
      this.logger.warn(`Rotated refresh token presented again within the grace: account ${stored.userId}, session ${stored.sessionId}`);
      throw new InvalidRefreshTokenException();
    }
    if (successor.isRevoked()) {
      if (successor.replacedBy !== null) {
        this.logger.warn(
          `Reuse of a refresh token whose successor was used, within the grace: account ${stored.userId}, session ${stored.sessionId} — revoking every session of the person`,
        );
        await revokeAllSessionsOfPerson(stored.userId, this.users, this.refreshTokens);
      }
      throw new InvalidRefreshTokenException();
    }
    if (successor.isExpired(now)) {
      throw new InvalidRefreshTokenException();
    }
    const user = await this.users.findById(successor.userId);
    if (!user?.canAuthenticate()) {
      await this.refreshTokens.revokeAllForUser(successor.userId);
      throw new InvalidRefreshTokenException();
    }
    const session = await this.sessionIssuer.issueFor(user, { userAgent, rotating: successor });
    // Said, by ids only: how often a renewal's answer is lost is worth knowing.
    this.logger.warn(`Refresh token renewed again within the grace: account ${successor.userId}, session ${successor.sessionId}, from ${successor.id}`);
    return session;
  }
}
