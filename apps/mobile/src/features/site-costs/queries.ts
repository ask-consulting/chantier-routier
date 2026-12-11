import { Permission } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { useAllows } from '@/features/session/use-permission';
import { useForgetWhenDenied } from '@/shared/lib/use-forget-when-denied';
import { fetchSiteCosts } from './api';
import { isWorksiteId } from './model';

export const siteCostsKey = (accountId: string, worksiteId: string) => ['site-costs', accountId, worksiteId] as const;

/** The route's two rights, on this very worksite: `budget:read` held on another one opens nothing here. */
export function useSeesSiteCosts(): (worksiteId: string | null) => boolean {
  const allows = useAllows();
  return (worksiteId) => isWorksiteId(worksiteId) && allows(Permission.WORKSITE_READ, worksiteId) && allows(Permission.BUDGET_READ, worksiteId);
}

/**
 * Read online, held in memory a minute after the screen at most, **never
 * written to the phone**: no shelf, no `keep` — amounts read stay off it.
 * Offline, an error the screen says as « online only ». The whole cache goes
 * with the account (`sessionEnded`).
 */
export function useSiteCosts(accountId: string, worksiteId: string, allowed: boolean) {
  useForgetWhenDenied(siteCostsKey(accountId, worksiteId), allowed);
  return useQuery({
    queryKey: siteCostsKey(accountId, worksiteId),
    queryFn: ({ signal }) => fetchSiteCosts(worksiteId, signal),
    enabled: allowed && Boolean(accountId),
    networkMode: 'always',
    gcTime: 60_000,
  });
}
