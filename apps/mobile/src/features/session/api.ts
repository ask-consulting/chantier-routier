import type { IAccountChoice, IUser } from '@chantia/shared';
import { apiClient, sessionClient, toAppError } from '@/shared/api/http-client';
import { replaceSession, startSession, type SessionTokens } from '@/shared/api/session';

/** What the API answers when it opens a session. */
interface OpenedSession extends SessionTokens {
  user: IUser;
}

/** Opens a session: the refresh token goes to the secure store before the person is signed in. */
async function opened(path: string, body?: object): Promise<IUser> {
  const { data } = await apiClient.post<OpenedSession>(path, body);
  await startSession({ accessToken: data.accessToken, refreshToken: data.refreshToken, expiresIn: data.expiresIn });
  return data.user;
}

export function signIn(email: string, password: string): Promise<IUser> {
  return opened('/auth/login', { email: email.trim(), password });
}

/** The public demonstration's account, as on the web: the API's own data, reset every day. */
export function openDemo(): Promise<IUser> {
  return opened('/auth/demo');
}

export async function fetchMe(): Promise<IUser> {
  return (await apiClient.get<IUser>('/auth/me')).data;
}

/** The caller's accounts — one per company — the current one marked. */
export async function fetchAccounts(): Promise<IAccountChoice[]> {
  return (await apiClient.get<IAccountChoice[]>('/auth/accounts')).data;
}

/**
 * The session moved to another of the person's accounts: the API revokes this
 * one and opens the other, and the new tokens replace these — the secure
 * store first. Sent by the session's own client, with the bearer given: the
 * switch holds the place of every renewal, so it must not wait on one itself.
 */
export async function switchAccount(accountId: string): Promise<IUser> {
  let user: IUser | null = null;
  await replaceSession(async (refreshToken, bearer) => {
    try {
      const { data } = await sessionClient.post<OpenedSession>(
        '/auth/switch',
        { refreshToken, accountId },
        { headers: { Authorization: `Bearer ${bearer}` } },
      );
      user = data.user;
      return { accessToken: data.accessToken, refreshToken: data.refreshToken, expiresIn: data.expiresIn };
    } catch (error) {
      throw toAppError(error);
    }
  });
  return user as unknown as IUser;
}
