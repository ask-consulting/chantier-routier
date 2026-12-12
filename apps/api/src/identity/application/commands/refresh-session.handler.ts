import { Inject, Logger } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { isWebSessionAttempt } from '@chantia/shared';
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
import { answerAgain, AnswerAgainDeps, answerWebAgain, orAnswerAgain } from '../services/answer-again';
import { endReplayedSession } from '../services/end-replayed-session';
import { revokeAllSessionsOfPerson } from '../services/revoke-person-sessions';
import { IssuedSession, SessionIssuer } from '../services/session-issuer.service';
import { MAX_GRACE_LINKS, RefreshToken } from '../../domain/entities/refresh-token.entity';
import { RefreshSessionCommand } from './refresh-session.command';

/**
 * Rotating refresh: every refresh mints a new token and kills the old one, so a
 * stolen token is usable at most once.
 *
 * Presenting an *already rotated* token, once its replacement was presented
 * too, is the tell-tale of a theft — the legitimate client would have moved on.
 * Since we cannot know which of the two parties is the thief, every session of
 * the person is revoked and both are forced to log in again. The replacement
 * never presented, its answer may simply be lost: that session alone ends
 * (`endReplayedSession`).
 *
 * Only a token *rotated* (it has a successor) is that mark, and only past
 * `ROTATION_GRACE_MS` — two tabs renewing together are not a theft. A token
 * revoked for any other reason (signed out, ended from « Mes appareils », a new
 * password) is merely over: a 401, and nothing else ends.
 *
 * Within the grace, a token whose successors were never served is renewed
 * again — from the one still standing, which is revoked in its place: renewals
 * whose answers never reached the client (pages reloaded mid-way) do not end
 * the session. See `renewWithinGrace` for what it takes. A client that sent an
 * attempt is given the same answer again instead (`answerAgain`). Every refusal
 * is the same 401.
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

    const { attempt } = command;
    const asked = attempt === null ? null : { kind: 'refresh' as const, presented: command.refreshToken, userId: stored.userId, attempt };
    if (asked && stored.replacedBy !== null) {
      if (!isWebSessionAttempt(asked.attempt)) {
        return answerAgain(stored, asked, this.answering());
      }
      const again = await answerWebAgain(stored, asked, this.answering());
      if (again) {
        return again;
      }
      // Not the same request: from here on, as without an attempt.
    }

    // Revoked: over. Revoked because it was rotated, and presented again past
    // the grace: its session ends, or every one of the person's.
    const now = new Date();
    if (stored.isRevoked() && !stored.isReplayed(now)) {
      if (stored.replacedBy !== null && !stored.isExpired(now)) {
        return this.renewWithinGrace(stored, command.userAgent, now);
      }
      throw new InvalidRefreshTokenException();
    }
    if (stored.isRevoked()) {
      await endReplayedSession(stored, this.users, this.refreshTokens);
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

    const attempted = asked ?? undefined;
    return orAnswerAgain(this.sessionIssuer.issueFor(user, { userAgent: command.userAgent, rotating: stored, attempted }), asked, this.answering());
  }

  /**
   * A token rotated less than `ROTATION_GRACE_MS` ago (its own grace, on the
   * server's clock), not expired. Its successors are followed while each was
   * replaced within the grace on behalf of a token presented
   * (`replacedInGrace`) — renewals whose answers never reached the client —
   * up to the one still standing, `MAX_GRACE_LINKS` links at most. That one
   * is renewed; the new token takes its account and session from it, never
   * from the request, and it is replaced only if it still stands at that
   * instant (`replace`): of two at once, one is renewed, the other gets the
   * 401.
   *
   * A link served by the client itself (replaced, not within the grace):
   * every session of the person ends, past the grace or not. A link of another
   * account or session, ended without a successor, missing, or past the
   * limit: the same 401, nothing else ends.
   */
  private async renewWithinGrace(stored: RefreshToken, userAgent: string | null, now: Date): Promise<IssuedSession> {
    const refused = (): never => {
      throw new InvalidRefreshTokenException();
    };
    let link = await this.refreshTokens.findById(stored.replacedBy!);
    for (let walked = 1; ; walked += 1) {
      // A switch of company keeps the session, not the account: never carried over.
      if (!link || link.userId !== stored.userId || link.sessionId !== stored.sessionId) {
        this.logger.warn(`Rotated refresh token presented again within the grace: account ${stored.userId}, session ${stored.sessionId}, after ${walked} link(s)`);
        return refused();
      }
      if (!link.isRevoked()) {
        return this.renewLink(link, userAgent, now, walked);
      }
      if (link.replacedBy === null) {
        return refused();
      }
      if (!link.replacedInGrace) {
        this.logger.warn(
          `Reuse of a refresh token whose successor was used, within the grace: account ${stored.userId}, session ${stored.sessionId}, after ${walked} link(s) — revoking every session of the person`,
        );
        await revokeAllSessionsOfPerson(stored.userId, this.users, this.refreshTokens);
        return refused();
      }
      if (walked >= MAX_GRACE_LINKS) {
        this.logger.warn(`Rotated refresh token presented again within the grace past ${MAX_GRACE_LINKS} links: account ${stored.userId}, session ${stored.sessionId}`);
        return refused();
      }
      link = await this.refreshTokens.findById(link.replacedBy);
    }
  }

  /** The standing end of the chain, renewed on behalf of the token presented. */
  private async renewLink(link: RefreshToken, userAgent: string | null, now: Date, walked: number): Promise<IssuedSession> {
    if (link.isExpired(now)) {
      throw new InvalidRefreshTokenException();
    }
    const user = await this.users.findById(link.userId);
    if (!user?.canAuthenticate()) {
      await this.refreshTokens.revokeAllForUser(link.userId);
      throw new InvalidRefreshTokenException();
    }
    // The compare-and-set is on this link: the loser of two at once gets the 401, without a second look.
    const session = await this.sessionIssuer.issueFor(user, { userAgent, rotating: link, inGrace: true });
    // Said, by ids only: how often a renewal's answer is lost is worth knowing.
    this.logger.warn(`Refresh token renewed again within the grace: account ${link.userId}, session ${link.sessionId}, from ${link.id}, after ${walked} link(s)`);
    return session;
  }

  private answering(): AnswerAgainDeps {
    return { users: this.users, refreshTokens: this.refreshTokens, tokenIssuer: this.tokenIssuer, sessionIssuer: this.sessionIssuer };
  }
}
