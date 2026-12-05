'use client';

import { useEffect, useState } from 'react';
import { InvitationForm } from './invitation-form';

/** What a token looks like: base64url, as the API mints it. Anything else is no token. */
const TOKEN = /^[A-Za-z0-9_-]{16,512}$/;

/**
 * Where the invitation's token is read (#166): the fragment of
 * `/invitation#<token>` — which never leaves the browser, so neither the
 * host's logs nor a Referer header ever see it — or the path of a link sent
 * before (`/invitation/<token>`), given as `fromPath`. Either way it is kept
 * in memory and wiped from the address at once (`history.replaceState`): not
 * in the history, not behind the back button, not in a copied address.
 */
export function readInvitationToken(hash: string, fromPath?: string): string | null {
  const candidate = fromPath ?? decodeURIComponent(hash.replace(/^#/, ''));
  return TOKEN.test(candidate) ? candidate : null;
}

export function InvitationFromLink({ fromPath }: { fromPath?: string }) {
  // Undefined until read: the address is only known in the browser.
  const [token, setToken] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    setToken(readInvitationToken(window.location.hash, fromPath));
    window.history.replaceState(window.history.state, '', '/invitation');
  }, [fromPath]);

  if (token === undefined) {
    return null;
  }
  // No token, or not one: the form answers as for any dead link.
  return <InvitationForm token={token ?? ''} />;
}
