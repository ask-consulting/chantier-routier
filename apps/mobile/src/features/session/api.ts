import type { IUser } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { startSession, type SessionTokens } from '@/shared/api/session';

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
