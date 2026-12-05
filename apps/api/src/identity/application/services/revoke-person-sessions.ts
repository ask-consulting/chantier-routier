import { RefreshTokenRepositoryPort } from '../../domain/ports/refresh-token-repository.port';
import { UserRepositoryPort } from '../../domain/ports/user-repository.port';

/**
 * A refresh token used twice: every session of the PERSON ends — in every
 * company, not only on the account the token was issued to (PR 2b). A switch
 * carries a session from one account to another; a thief who switched first
 * must not keep the session they took. The account itself always, even
 * should its person no longer be found.
 */
export async function revokeAllSessionsOfPerson(
  accountId: string,
  users: Pick<UserRepositoryPort, 'accountIdsOfPerson'>,
  refreshTokens: Pick<RefreshTokenRepositoryPort, 'revokeAllForUser'>,
): Promise<void> {
  const accounts = new Set([accountId, ...(await users.accountIdsOfPerson(accountId))]);
  for (const account of accounts) {
    await refreshTokens.revokeAllForUser(account);
  }
}
