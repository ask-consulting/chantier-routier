import type { IInvitationPreview, IUser } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { startSession, type SessionTokens } from '@/shared/api/session';

interface OpenedSession extends SessionTokens {
  user: IUser;
}

/** What the invitation shows before anything is asked: the token in the body, never in the address (#145). */
export async function previewInvitation(token: string): Promise<IInvitationPreview> {
  return (await apiClient.post<IInvitationPreview>('/auth/invitation/preview', { token })).data;
}

/** The code goes to the invited address, never to this screen. The API answers the same whatever it did. */
export async function requestInvitationCode(token: string): Promise<void> {
  await apiClient.post('/auth/invitation/code', { token });
}

async function opened(path: string, body: object): Promise<IUser> {
  const { data } = await apiClient.post<OpenedSession>(path, body);
  await startSession({ accessToken: data.accessToken, refreshToken: data.refreshToken, expiresIn: data.expiresIn });
  return data.user;
}

/** A new person: their password, and the name they confirmed or corrected (#132). */
export function acceptWithPassword(
  token: string,
  code: string,
  password: string,
  name: { firstName: string; lastName: string },
): Promise<IUser> {
  return opened('/auth/accept-invitation', { token, code, password, ...name });
}

/** A person who already signs in to Chantia: the invitation's address, and the password they have. */
export function acceptWithExistingAccount(token: string, code: string, email: string, password: string): Promise<IUser> {
  return opened('/auth/accept-invitation/existing-account', { token, code, email, password });
}
