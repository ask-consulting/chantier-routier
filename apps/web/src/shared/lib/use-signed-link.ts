'use client';

import { useEffect, useState } from 'react';
import { ApiError } from '@/shared/api/http-client';

interface SignedLink {
  url: string;
  expiresAt: string;
}

/**
 * The least a link just received stays offered. The API signs it by its own
 * clock, for a minute at the very least (`FILE_URL_TTL_SECONDS` is held to it);
 * a computer set ahead would read it as already expired, and no photo could
 * ever be opened there.
 */
export const LINK_SHOWN_AT_LEAST_MS = 60_000;

/**
 * A private file's link, signed by the API for a few minutes: asked for on the
 * click, held by this component alone — no cache, no storage — and let go once
 * expired or once opened, so the button comes back to ask for a new one. A
 * computer set behind may offer a link already dead: the store refuses it, and
 * the way to a fresh one is there. `gone`: the API's one 404, whatever the reason.
 */
export function useSignedLink(fetchLink: () => Promise<SignedLink>) {
  const [link, setLink] = useState<SignedLink | null>(null);
  const [failed, setFailed] = useState<'gone' | 'retry' | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!link) {
      return undefined;
    }
    const timer = setTimeout(() => setLink(null), Math.max(LINK_SHOWN_AT_LEAST_MS, Date.parse(link.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [link]);

  const ask = async () => {
    setPending(true);
    setFailed(null);
    try {
      setLink(await fetchLink());
    } catch (error) {
      setFailed(error instanceof ApiError && error.status === 404 ? 'gone' : 'retry');
    } finally {
      setPending(false);
    }
  };

  // After the click is over: the browser still follows the link it was made on.
  const opened = () => void setTimeout(() => setLink(null), 0);

  return { url: link?.url ?? null, failed, pending, ask, opened };
}
