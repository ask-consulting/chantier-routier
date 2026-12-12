import { Permission, type IWorksiteFinanceSummary } from '@chantia/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { MY_ACCESS_KEY, useAccessSettled, useAllows } from '@/features/session/use-permission';
import { apiClient } from '@/shared/api/http-client';
import { useOnline } from '@/shared/api/online';
import { useForgetWhenDenied } from '@/shared/lib/use-forget-when-denied';
import { directionRow, type DirectionRow } from './model';

export const directionKey = (accountId: string) => ['direction', accountId] as const;

/** Only the worksites where the account holds `worksite:read` and `budget:read`: the API lists no other. */
async function fetchDirection(signal?: AbortSignal): Promise<DirectionRow[]> {
  return (await apiClient.get<IWorksiteFinanceSummary[]>('/finances/worksites', { signal })).data.map(directionRow);
}

/**
 * Online only, **never written to the phone**, forgotten when `budget:read` is
 * held nowhere any more. Every budget is on one screen, so it is stricter than
 * a worksite's costs (`useSiteCosts`): out of the foreground or out of network,
 * the amounts leave memory at once; back, the rights are read again, then the
 * amounts — never an old one meanwhile, and none left by a screen closed before.
 * One worksite's right taken away, either of the two: its line goes with the
 * rights, before the list is read again.
 */
export function useDirection(accountId: string) {
  const queries = useQueryClient();
  const online = useOnline();
  const allows = useAllows();
  const allowed = allows(Permission.BUDGET_READ);
  const [away, setAway] = useState(false);
  useEffect(() => {
    let left = false;
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        left = true;
        setAway(true);
      } else if (state === 'active' && left) {
        left = false;
        void queries.invalidateQueries({ queryKey: [...MY_ACCESS_KEY, accountId] }).then(() => !left && setAway(false));
      }
    });
    return () => listener.remove();
  }, [queries, accountId]);
  const shown = allowed && online && !away;
  useForgetWhenDenied(directionKey(accountId), shown);
  const settled = useAccessSettled();
  const read = useQuery({
    queryKey: directionKey(accountId),
    queryFn: ({ signal }) => fetchDirection(signal),
    enabled: shown && Boolean(accountId) && settled,
    refetchOnWindowFocus: false,
    networkMode: 'always',
    // Gone with the screen: closed, nothing here would hear the app being left.
    gcTime: 0,
  });
  const seen = ({ worksiteId }: DirectionRow) => allows(Permission.WORKSITE_READ, worksiteId) && allows(Permission.BUDGET_READ, worksiteId);
  return { allowed, online, read, rows: shown ? read.data?.filter(seen) : undefined };
}
