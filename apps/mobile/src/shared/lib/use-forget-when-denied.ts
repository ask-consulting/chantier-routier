import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect } from 'react';

/**
 * A right taken away while a screen is open: what was read under it leaves
 * the cache at once — every query under `key`, a prefix — not a minute later
 * when the screen goes. Data read online only (costs, clients) is never kept
 * on the phone; this keeps it off the memory too once the right falls.
 */
export function useForgetWhenDenied(key: QueryKey, allowed: boolean): void {
  const queries = useQueryClient();
  // The key as a string: a new array each render must not run the effect again.
  const hash = JSON.stringify(key);
  useEffect(() => {
    if (!allowed) {
      queries.removeQueries({ queryKey: JSON.parse(hash) as QueryKey });
    }
  }, [allowed, queries, hash]);
}
