import { Permission } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { useAccessSettled, useAllows } from '@/features/session/use-permission';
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
 * Read online, gone from memory with the screen, **never written to the
 * phone**: no shelf, no `keep` — amounts read stay off it.
 * Offline, an error the screen says as « online only ». The whole cache goes
 * with the account (`sessionEnded`).
 */
export function useSiteCosts(accountId: string, worksiteId: string, allowed: boolean) {
  useForgetWhenDenied(siteCostsKey(accountId, worksiteId), allowed);
  const settled = useAccessSettled();
  return useQuery({
    queryKey: siteCostsKey(accountId, worksiteId),
    queryFn: ({ signal }) => fetchSiteCosts(worksiteId, signal),
    // Never read again on coming back to the app alongside the rights (a 403 if budget:read fell meanwhile):
    // their reading turns `enabled` off, their answer on again — the stale costs read then, once, if still allowed (as the web, #713).
    enabled: allowed && Boolean(accountId) && settled,
    refetchOnWindowFocus: false,
    networkMode: 'always',
    // Opened again, nothing of a reading made before: not even while the new one comes.
    gcTime: 0,
  });
}
