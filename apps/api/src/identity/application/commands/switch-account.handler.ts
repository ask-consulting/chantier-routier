import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { AccountDisabledException, InvalidRefreshTokenException } from '../../domain/exceptions/identity.exceptions';
import {
  REFRESH_TOKEN_REPOSITORY_PORT,
  RefreshTokenRepositoryPort,
} from '../../domain/ports/refresh-token-repository.port';
import { TOKEN_ISSUER_PORT, TokenIssuerPort } from '../../domain/ports/token-issuer.port';
import { USER_REPOSITORY_PORT, UserRepositoryPort } from '../../domain/ports/user-repository.port';
import { answerAgain, AnswerAgainDeps, orAnswerAgain } from '../services/answer-again';
import { endReplayedSession } from '../services/end-replayed-session';
import { IssuedSession, SessionIssuer } from '../services/session-issuer.service';
import { SwitchAccountCommand } from './switch-account.command';

/**
 * Moving this device's session to another of the person's accounts (PR 2b).
 *
 * One company at a time per device: the session's refresh token is revoked in
 * the same transaction as the new one is stored. Any account that is not one
 * of the person's usable ones — unknown, another person's, deactivated, not
 * yet joined, the current one — gets the same 404, after the same query.
 *
 * A token already replaced is a 401 whatever else is wrong: a 403 or a 404 tells
 * the client that its token still stands, and that it may stay where it is.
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
    const { attempt } = command;
    const asked = attempt === null ? null : { kind: 'switch' as const, presented: command.refreshToken, userId: command.targetAccountId, attempt };
    // This switch again, its answer lost: the same one, while it stands.
    if (asked && session?.replacedBy && session.userId === command.accountId) {
      if (!(await this.users.findById(command.accountId))?.canAuthenticate()) {
        throw new InvalidRefreshTokenException();
      }
      return answerAgain(session, asked, this.answering());
    }
    // A token already replaced, coming back past the grace: the same rule as on
    // /auth/refresh — its session ends, or every one of the person's, in every
    // company. Revoked otherwise (or just now): refused below, nothing more.
    if (session?.isReplayed()) {
      await endReplayedSession(session, this.users, this.refreshTokens);
      throw new InvalidRefreshTokenException();
    }
    if (!session?.isUsable() || session.userId !== command.accountId) {
      throw new InvalidRefreshTokenException();
    }
    const me = await this.users.findById(command.accountId);
    // Read fresh — active, not since deactivated — before it is left.
    if (!me?.canAuthenticate()) {
      throw new AccountDisabledException();
    }
    const target =
      command.targetAccountId !== command.accountId
        ? await this.users.openAccountOfPerson(me.personId, command.targetAccountId, new Date())
        : null;
    if (!target) {
      throw new ResourceNotFoundException('Account', command.targetAccountId);
    }
    const attempted = asked ?? undefined;
    return orAnswerAgain(this.sessionIssuer.issueFor(target, { userAgent: command.userAgent, replacing: session, attempted }), asked, this.answering());
  }

  private answering(): AnswerAgainDeps {
    return { users: this.users, refreshTokens: this.refreshTokens, tokenIssuer: this.tokenIssuer, sessionIssuer: this.sessionIssuer };
  }
}
