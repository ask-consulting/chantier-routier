import { ApiError, Permission } from '@chantia/shared';
import { hashKey, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect } from 'react';
import { MY_ACCESS_KEY, useAllows } from '@/features/session/use-permission';

/**
 * What the account reads of a worksite's safety: everything, or its own —
 * with the names of who was there, or without. Part of the key of what is
 * read: another right never shows what was read under the one before.
 */
export type HseScope = 'all' | 'own-named' | 'own';

export function useHseScope(worksiteId: string): HseScope | null {
  const allows = useAllows();
  if (allows(Permission.HSE_READ, worksiteId)) {
    return 'all';
  }
  return allows(Permission.HSE_REPORT, worksiteId) ? (allows(Permission.TIMESHEET_READ, worksiteId) ? 'own-named' : 'own') : null;
}

/**
 * Rights changed while a screen is open: what was read under another scope
 * leaves the memory at once. Refused by the API before this phone knew, a
 * page further included: so does what was read, and the rights are read again.
 * `key`: the list's, without its scope.
 */
export function useOnlyThisScope(key: QueryKey, scope: HseScope | null, failure: unknown): void {
  const queries = useQueryClient();
  // The key as a string: a new array each render must not run the effects again.
  const hash = hashKey(key);
  useEffect(() => {
    queries.removeQueries({ queryKey: JSON.parse(hash) as QueryKey, predicate: ({ queryKey }) => queryKey.at(-1) !== scope });
  }, [queries, hash, scope]);
  useEffect(() => {
    if (failure instanceof ApiError && failure.status === 403) {
      // Emptied, not removed: a list removed while it is shown would be asked again at once, and refused again, without end.
      for (const list of queries.getQueryCache().findAll({ queryKey: JSON.parse(hash) as QueryKey })) {
        list.setState({ data: undefined });
      }
      void queries.invalidateQueries({ queryKey: MY_ACCESS_KEY });
    }
  }, [queries, hash, failure]);
}
