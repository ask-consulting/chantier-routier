'use client';

import { useEffect, useState } from 'react';
import { ApiError } from '@/shared/api/http-client';

interface SignedLink {
  url: string;
  expiresAt: string;
}

/**
 * The least a link just received stays offered. The API signs it for a few
 * minutes by its own clock; a computer set ahead would read it as already
 * expired, and no photo could ever be opened there.
 */
export const LINK_SHOWN_AT_LEAST_MS = 60_000;

/**
 * A private file's link, signed by the API for a few minutes: asked for on the
 * click, held by this component alone — no cache, no storage — and let go once
 * expired, so the button comes back to ask for a new one. `gone`: the API's one
 * 404, whatever the reason.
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

  return { url: link?.url ?? null, failed, pending, ask };
}
