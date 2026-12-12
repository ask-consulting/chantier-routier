import { RefreshToken } from '../../domain/entities/refresh-token.entity';
import { InvalidRefreshTokenException } from '../../domain/exceptions/identity.exceptions';
import { RefreshTokenRepositoryPort } from '../../domain/ports/refresh-token-repository.port';
import { AttemptedRotation, TokenIssuerPort } from '../../domain/ports/token-issuer.port';
import { UserRepositoryPort } from '../../domain/ports/user-repository.port';
import { endReplayedSession } from './end-replayed-session';
import { IssuedSession, SessionIssuer } from './session-issuer.service';

/** How long after a token was replaced its answer may be given again: a phone a week without network. */
export const ANSWER_AGAIN_MS = 7 * 24 * 3_600_000;

export interface AnswerAgainDeps {
  users: Pick<UserRepositoryPort, 'findById' | 'accountIdsOfPerson'>;
  refreshTokens: Pick<RefreshTokenRepositoryPort, 'findByTokenHash' | 'findById' | 'revokeSession' | 'revokeAllForUser'>;
  tokenIssuer: Pick<TokenIssuerPort, 'hashToken' | 'tokenFor'>;
  sessionIssuer: Pick<SessionIssuer, 'handOut'>;
}

/** What the client asked, the same each time it sends it. */
type Asked = Pick<AttemptedRotation, 'kind' | 'presented' | 'userId' | 'attempt'>;

/**
 * A token already replaced, presented again with an attempt. The very request
 * that replaced it — same token, same attempt, same account to arrive in — is
 * given the same token again while that one stands, never presented, with its
 * expiry unchanged. Nothing is written but a new access token signed, from the
 * account as it is now.
 *
 * Anything else is the rule of a token presented again (`endReplayedSession`),
 * without waiting for the grace to pass: the caller is not the one answered.
 */
export async function answerAgain(replaced: RefreshToken, asked: Asked, { users, refreshTokens, tokenIssuer, sessionIssuer }: AnswerAgainDeps): Promise<IssuedSession> {
  const next = await refreshTokens.findById(replaced.replacedBy!);
  const token = next && tokenIssuer.tokenFor({ ...asked, id: next.id, sessionId: next.sessionId });
  const late = Date.now() - replaced.revokedAt!.getTime() >= ANSWER_AGAIN_MS;
  if (!next || !token || tokenIssuer.hashToken(token) !== next.tokenHash || !next.isUsable() || late) {
    await endReplayedSession(replaced, users, refreshTokens);
    throw new InvalidRefreshTokenException();
  }
  const user = await users.findById(next.userId);
  if (!user?.canAuthenticate()) {
    await refreshTokens.revokeAllForUser(next.userId);
    throw new InvalidRefreshTokenException();
  }
  return sessionIssuer.handOut(user, next.sessionId, token);
}

/**
 * The same request sent twice at once: the one that replaced nothing reads the
 * token once more, and is answered as if it had come after. Only with an
 * attempt — without one, its 401 stands: renewing again would end the session
 * the other has just received.
 */
export async function orAnswerAgain(issuing: Promise<IssuedSession>, asked: Asked | null, deps: AnswerAgainDeps): Promise<IssuedSession> {
  try {
    return await issuing;
  } catch (error) {
    if (asked && error instanceof InvalidRefreshTokenException) {
      const now = await deps.refreshTokens.findByTokenHash(deps.tokenIssuer.hashToken(asked.presented));
      if (now?.replacedBy) {
        return answerAgain(now, asked, deps);
      }
    }
    throw error;
  }
}
