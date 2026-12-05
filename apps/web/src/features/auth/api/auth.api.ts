import type { IAccessGrant, IAccountChoice, IInvitationPreview, IUser, Permission } from '@chantia/shared';
import { apiFetch, authFetch } from '@/shared/api/http-client';

/**
 * The authentication endpoints, in one place.
 *
 * Two destinations, and the split is the security model:
 *
 *   - `authFetch` reaches **Next's own handlers**, which hold the refresh token
 *     in an httpOnly cookie. The browser never sees that token, so a script that
 *     manages to run on the page cannot steal a thirty-day credential.
 *   - `apiFetch` reaches the Nest API directly, carrying the five-minute access
 *     token. `previewInvitation` is the exception that needs neither: the token
 *     in the URL *is* the credential.
 */

export interface SessionResponse {
  accessToken: string;
  expiresIn: number;
  user: IUser;
  /** Every amount of the organization is counted in this one. */
  currency: string;
}

export function signIn(email: string, password: string): Promise<SessionResponse> {
  return authFetch<SessionResponse>('login', { email, password });
}

export function acceptInvitation(token: string, code: string, password: string): Promise<SessionResponse> {
  return authFetch<SessionResponse>('accept-invitation', { token, code, password });
}

/**
 * « Send me the code » (#126): the code goes to the invited address, never to
 * this page. The API answers the same whatever it did — there is nothing to read.
 */
export async function requestInvitationCode(token: string): Promise<void> {
  await apiFetch<void>(`/auth/invitation/${encodeURIComponent(token)}/code`, { method: 'POST' });
}

/** Joining a company with the password one already has: the invitation's address is sent back. */
export function acceptInvitationWithExistingAccount(
  token: string,
  code: string,
  email: string,
  password: string,
): Promise<SessionResponse> {
  return authFetch<SessionResponse>('accept-invitation/existing-account', { token, code, email, password });
}

/** Moves this browser's session to another of one's accounts. */
export function switchAccount(accountId: string): Promise<SessionResponse> {
  return authFetch<SessionResponse>('switch', { accountId }, { withAccess: true });
}

/** The companies one may switch to: one's own usable accounts, this one marked. */
export function fetchMyAccounts(): Promise<IAccountChoice[]> {
  return apiFetch<IAccountChoice[]>('/auth/accounts');
}

/** Joining a company with the password one already has: the invitation's address is sent back. */
export function acceptInvitationWithExistingAccount(token: string, email: string, password: string): Promise<SessionResponse> {
  return authFetch<SessionResponse>('accept-invitation/existing-account', { token, email, password });
}

/** Moves this browser's session to another of one's accounts. */
export function switchAccount(accountId: string): Promise<SessionResponse> {
  return authFetch<SessionResponse>('switch', { accountId }, { withAccess: true });
}

/** The companies one may switch to: one's own usable accounts, this one marked. */
export function fetchMyAccounts(): Promise<IAccountChoice[]> {
  return apiFetch<IAccountChoice[]>('/auth/accounts');
}

export function refreshSession(): Promise<SessionResponse> {
  return authFetch<SessionResponse>('refresh');
}

export function signOut(): Promise<void> {
  return authFetch<void>('logout');
}

/**
 * Who an invitation is for, before anyone types a password.
 *
 * Public by design — it lets the page greet the invitee by name and fail early
 * on a dead link, instead of showing an anonymous form that only rejects after a
 * password has been entered twice. It returns a first name and an organisation,
 * never an email or a role.
 */
export function previewInvitation(token: string): Promise<IInvitationPreview> {
  return apiFetch<IInvitationPreview>(`/auth/invitation/${token}`);
}

/** What the signed-in account may do, and on which worksites. */
export function fetchMyAccess(): Promise<IAccessGrant & { permissions: Permission[] }> {
  return apiFetch<IAccessGrant & { permissions: Permission[] }>('/me/access');
}
