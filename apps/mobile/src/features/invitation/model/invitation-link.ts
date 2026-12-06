/**
 * The one link the app takes by its scheme (#180, PR4):
 * `chantia://invitation#<token>` — the invitation's token in the fragment,
 * as on the web (`/invitation#<token>`).
 *
 * The `chantia://` scheme is not the app's alone on Android: another app may
 * declare it and catch the link. The token by itself accepts nothing — the
 * code goes to the invited address by mail — so the risk is bounded; and the
 * scheme carries invitations only: never a session's token, never an action.
 * Anything else that arrives by it is ignored.
 */
const TOKEN = /^[A-Za-z0-9_-]{16,512}$/;

export function invitationTokenFrom(url: string | null | undefined): string | null {
  if (!url) {
    return null;
  }
  const match = /^chantia:\/\/\/?invitation\/?#(.*)$/.exec(url.trim());
  if (!match) {
    return null;
  }
  const token = match[1] ?? '';
  return TOKEN.test(token) ? token : null;
}
