import { Logger } from '@nestjs/common';
import { MAX_GRACE_LINKS, RefreshToken } from '../../domain/entities/refresh-token.entity';
import { RefreshTokenRepositoryPort } from '../../domain/ports/refresh-token-repository.port';
import { UserRepositoryPort } from '../../domain/ports/user-repository.port';
import { revokeAllSessionsOfPerson } from './revoke-person-sessions';

const logger = new Logger('EndReplayedSession');

/**
 * A token rotated, presented again past its grace (`isReplayed`): on a refresh
 * and on a switch alike, the caller answers its 401, and this ends, by how the
 * chain after it stands:
 *
 * - its last token still standing, none ever presented: its session alone, in
 *   every company. The answer that carried the next one may never have arrived
 *   — a phone that lost the network, then slept. The other devices stay;
 * - its last token over without a successor (« Mes appareils », expired), none
 *   ever presented: nothing more, its session is over already;
 * - one of them presented since: every session of the person, be this one over
 *   or not. Two holders, one of them moved on.
 *
 * One after it presented within its own grace counts as a link of that grace,
 * so as never presented: its session alone ends, and this is meant.
 *
 * A chain that cannot be read to its end — a link missing, of another session,
 * or past the longest the grace can make — ends them all.
 */
export async function endReplayedSession(
  replayed: RefreshToken,
  users: Pick<UserRepositoryPort, 'accountIdsOfPerson'>,
  refreshTokens: Pick<RefreshTokenRepositoryPort, 'findById' | 'revokeSession' | 'revokeAllForUser'>,
): Promise<void> {
  const last = await lastNeverPresented(replayed, refreshTokens);
  // By ids only, never a token.
  const about = `Rotated refresh token presented again: account ${replayed.userId}, session ${replayed.sessionId}`;
  if (!last) {
    logger.warn(`${about} — one after it was too, revoking every session of the person`);
    // The person's, in every company: the token may have been switched away.
    await revokeAllSessionsOfPerson(replayed.userId, users, refreshTokens);
  } else if (last.isUsable()) {
    logger.warn(`${about} — none after it ever was, ending this session`);
    await refreshTokens.revokeSession(replayed.sessionId);
  } else {
    logger.warn(`${about} — none after it ever was, already over`);
  }
}

/** The end of the chain, along the links renewed within the grace on behalf of another token: never presented themselves. Null: one was, or the chain cannot be read. */
async function lastNeverPresented(replayed: RefreshToken, refreshTokens: Pick<RefreshTokenRepositoryPort, 'findById'>): Promise<RefreshToken | null> {
  let next = replayed.replacedBy;
  // One more than the grace follows: its last renewal adds a link.
  for (let walked = 0; next !== null && walked <= MAX_GRACE_LINKS; walked += 1) {
    const link = await refreshTokens.findById(next);
    if (!link || link.sessionId !== replayed.sessionId) {
      return null;
    }
    if (link.replacedBy === null) {
      return link;
    }
    if (!link.replacedInGrace) {
      return null;
    }
    next = link.replacedBy;
  }
  return null;
}
