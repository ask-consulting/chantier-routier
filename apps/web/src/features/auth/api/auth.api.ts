import type { IAccessGrant, IAccountChoice, IChangePassword, IInvitationPreview, IUpdatePreferences, IUser, Permission } from '@chantia/shared';
import { apiFetch, authFetch } from '@/shared/api/http-client';
import { underSessionLock } from './session-lock';

/**
 * The authentication endpoints, in one place.
 *
 * Two destinations, and the split is the security model:
 *
 *   - `authFetch` reaches **Next's own handlers**, which hold the refresh token
 *     in an httpOnly cookie. The browser never sees that token, so a script that
 *     manages to run on the page cannot steal a thirty-day credential.
 *   - `apiFetch` reaches the Nest API directly, carrying the five-minute access
 *     token. `previewInvitation` and `requestInvitationCode` need neither: the
 *     invitation's token *is* the credential — sent in the body, never in the
 *     address, which every proxy on the way writes to its logs (#145).
 */

export interface SessionResponse {
  accessToken: string;
  expiresIn: number;
  user: IUser;
  /** Every amount of the organization is counted in this one. */
  currency: string;
}

// Opening a session replaces the refresh cookie, and ends the one it held: under the same lock.
export function signIn(email: string, password: string): Promise<SessionResponse> {
  return underSessionLock((signal) => authFetch<SessionResponse>('login', { email, password }, { signal }));
}

/** « Essayer la démo »: the demonstration's session, for a browser that has none. */
export function enterDemo(): Promise<SessionResponse> {
  return underSessionLock((signal) => authFetch<SessionResponse>('demo', {}, { signal }));
}

/** With the name the new person confirmed or corrected (#132): theirs from then on. */
export function acceptInvitation(
  token: string,
  code: string,
  password: string,
  name: { firstName: string; lastName: string },
): Promise<SessionResponse> {
  return underSessionLock((signal) => authFetch<SessionResponse>('accept-invitation', { token, code, password, ...name }, { signal }));
}

/**
 * « Send me the code » (#126): the code goes to the invited address, never to
 * this page. The API answers the same whatever it did — there is nothing to read.
 */
export async function requestInvitationCode(token: string): Promise<void> {
  // The link in the body, never the address: intermediaries log addresses (#145).
  await apiFetch<void>('/auth/invitation/code', { method: 'POST', data: { token } });
}

/** Joining a company with the password one already has: the invitation's address is sent back. */
export function acceptInvitationWithExistingAccount(
  token: string,
  code: string,
  email: string,
  password: string,
): Promise<SessionResponse> {
  return underSessionLock((signal) =>
    authFetch<SessionResponse>('accept-invitation/existing-account', { token, code, email, password }, { signal }),
  );
}

/** Moves this browser's session to another of one's accounts. */
// The calls that present the refresh cookie: one at a time, across tabs.
export function switchAccount(accountId: string): Promise<SessionResponse> {
  return underSessionLock((signal) => authFetch<SessionResponse>('switch', { accountId }, { withAccess: true, signal }));
}

/** The companies one may switch to: one's own usable accounts, this one marked. */
export function fetchMyAccounts(): Promise<IAccountChoice[]> {
  return apiFetch<IAccountChoice[]>('/auth/accounts');
}

export function refreshSession(): Promise<SessionResponse> {
  return underSessionLock((signal) => authFetch<SessionResponse>('refresh', undefined, { signal }));
}

export function signOut(): Promise<void> {
  // The refresh cookie names the session to end: no access token needed.
  return underSessionLock((signal) => authFetch<void>('logout', undefined, { signal }));
}

/**
 * Who an invitation is for, before anyone types a password.
 *
 * Public by design — it lets the page greet the invitee by name and fail early
 * on a dead link, instead of showing an anonymous form that only rejects after a
 * password has been entered twice. It returns a first name and an organisation,
 * never an email or a role.
 */
/**
 * A new password: the API answers 204 and ends every session of the person —
 * this one too. A wrong current password is a 401, never renewed
 * (`change-password` is in the client's NEVER_RENEW).
 */
export async function changePassword(payload: IChangePassword): Promise<void> {
  await apiFetch<void>('/auth/change-password', { method: 'POST', data: payload });
}

export function previewInvitation(token: string): Promise<IInvitationPreview> {
  return apiFetch<IInvitationPreview>('/auth/invitation/preview', { method: 'POST', data: { token } });
}

/** What the signed-in account may do, and on which worksites. */
export function fetchMyAccess(): Promise<IAccessGrant & { permissions: Permission[] }> {
  return apiFetch<IAccessGrant & { permissions: Permission[] }>('/me/access');
}

/** One's own interface language, kept on the account: notifications and emails are written in it. */
export function updatePreferences(data: IUpdatePreferences): Promise<IUser> {
  return apiFetch<IUser>('/auth/preferences', { method: 'PATCH', data });
}
