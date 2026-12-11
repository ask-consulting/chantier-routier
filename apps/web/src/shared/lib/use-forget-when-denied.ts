'use client';

import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect } from 'react';

/**
 * A right taken away while a screen is open: what was read under it leaves
 * the cache at once — every query under `key`, a prefix — not minutes later
 * when the cache lets it go. The phone's hook of the same name (#688).
 */
export function useForgetWhenDenied(key: QueryKey, allowed: boolean): void {
  const queries = useQueryClient();
  // The key as text: a new array each render must not run the effect again.
  const hash = JSON.stringify(key);
  useEffect(() => {
    if (!allowed) {
      queries.removeQueries({ queryKey: JSON.parse(hash) as QueryKey });
    }
  }, [allowed, queries, hash]);
}
