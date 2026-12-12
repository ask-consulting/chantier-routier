import { isWebSessionAttempt } from '@chantia/shared';
import { RefreshToken } from '../../domain/entities/refresh-token.entity';
import { InvalidRefreshTokenException } from '../../domain/exceptions/identity.exceptions';
import { RefreshTokenRepositoryPort } from '../../domain/ports/refresh-token-repository.port';
import { AttemptedRotation, TokenIssuerPort } from '../../domain/ports/token-issuer.port';
import { UserRepositoryPort } from '../../domain/ports/user-repository.port';
import { endReplayedSession } from './end-replayed-session';
import { IssuedSession, SessionIssuer } from './session-issuer.service';

/** How long after a token was replaced its answer may be given again: a phone a week without network. */
export const ANSWER_AGAIN_MS = 7 * 24 * 3_600_000;
/** The same, for the web's server. */
export const WEB_ANSWER_AGAIN_MS = 2 * 60_000;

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
export async function answerAgain(replaced: RefreshToken, asked: Asked, deps: AnswerAgainDeps): Promise<IssuedSession> {
  const again = await sameAnswer(replaced, asked, ANSWER_AGAIN_MS, deps);
  if (!again) {
    await endReplayedSession(replaced, deps.users, deps.refreshTokens);
    throw new InvalidRefreshTokenException();
  }
  return again;
}

/** As `answerAgain`, for the web's attempt. `null`: not that request, nothing done — the rule without an attempt applies. */
export function answerWebAgain(replaced: RefreshToken, asked: Asked, deps: AnswerAgainDeps): Promise<IssuedSession | null> {
  return sameAnswer(replaced, asked, WEB_ANSWER_AGAIN_MS, deps);
}

/** The session the very same request was given, `within` this long of it and while it stands; `null` for any other. */
async function sameAnswer(replaced: RefreshToken, asked: Asked, within: number, { users, refreshTokens, tokenIssuer, sessionIssuer }: AnswerAgainDeps): Promise<IssuedSession | null> {
  const next = await refreshTokens.findById(replaced.replacedBy!);
  const token = next && tokenIssuer.tokenFor({ ...asked, id: next.id, sessionId: next.sessionId });
  const late = Date.now() - replaced.revokedAt!.getTime() >= within;
  if (!next || !token || tokenIssuer.hashToken(token) !== next.tokenHash || !next.isUsable() || late) {
    return null;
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
 * the other has just received. The web's, not that request: the same 401.
 */
export async function orAnswerAgain(issuing: Promise<IssuedSession>, asked: Asked | null, deps: AnswerAgainDeps): Promise<IssuedSession> {
  try {
    return await issuing;
  } catch (error) {
    if (asked && error instanceof InvalidRefreshTokenException) {
      const now = await deps.refreshTokens.findByTokenHash(deps.tokenIssuer.hashToken(asked.presented));
      const again = now?.replacedBy ? await (isWebSessionAttempt(asked.attempt) ? answerWebAgain : answerAgain)(now, asked, deps) : null;
      if (again) {
        return again;
      }
    }
    throw error;
  }
}
