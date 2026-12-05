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
  // No decoding: a base64url token has nothing to decode, and a malformed
  // escape must not throw — it is simply not a token.
  const candidate = fromPath ?? hash.replace(/^#/, '');
  return TOKEN.test(candidate) ? candidate : null;
}

export function InvitationFromLink({ fromPath }: { fromPath?: string }) {
  // Undefined until read: the address is only known in the browser.
  const [token, setToken] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    const hash = window.location.hash;
    // Wiped first, before anything that could fail: whatever follows, the
    // address no longer holds it.
    window.history.replaceState(window.history.state, '', '/invitation');
    setToken(readInvitationToken(hash, fromPath));
  }, [fromPath]);

  if (token === undefined) {
    return null;
  }
  // No token, or not one: the form answers as for any dead link.
  return <InvitationForm token={token ?? ''} />;
}
