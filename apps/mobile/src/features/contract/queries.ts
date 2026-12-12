import type { ILinearView, IWorksiteContractAmounts } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/http-client';
import { useAccessSettled } from '@/features/session/use-permission';
import { fetchWorksiteContract } from '@/features/worksites/api';
import { fromApiOrPhone, type Read } from '@/shared/offline/from-api-or-phone';
import { factsOf, type MarketFacts } from './model/facts';
import { LINEAR_PAGE_SIZE } from './model/linear';
import { keepFacts, readFacts } from './storage';

export const contractKeys = {
  /** Everything read under contract:read: the prefix of every key below. */
  all: ['contract'] as const,
  facts: (accountId: string, worksiteId: string) => ['contract', 'facts', accountId, worksiteId] as const,
  amounts: (accountId: string, worksiteId: string) => ['contract', 'amounts', accountId, worksiteId] as const,
  linear: (accountId: string, worksiteId: string, page: number) => ['contract', 'linear', accountId, worksiteId, page] as const,
};

/** The market sheet's facts, cut down before anything is kept; offline, the copy kept. Asked only with `contract:read` on the worksite. */
export function useMarketFacts(accountId: string, worksiteId: string, enabled: boolean) {
  return useQuery({
    queryKey: contractKeys.facts(accountId, worksiteId),
    queryFn: (): Promise<Read<MarketFacts | null>> =>
      fromApiOrPhone(
        async () => factsOf(await fetchWorksiteContract(worksiteId)),
        (facts) => keepFacts(accountId, worksiteId, facts),
        (facts) => facts,
        () => readFacts(accountId, worksiteId),
      ),
    networkMode: 'always',
    enabled,
  });
}

/** `contract:read` and `budget:read` on the worksite: the amounts, or `null` without a sheet. */
async function fetchAmounts(worksiteId: string): Promise<IWorksiteContractAmounts | null> {
  return (await apiClient.get<IWorksiteContractAmounts | null>(`/worksites/${encodeURIComponent(worksiteId)}/contract/amounts`)).data;
}

/**
 * The market's amounts, like the costs: online only, a minute in memory once
 * the screen is closed, never on the phone. Asked only with `budget:read` on
 * the worksite.
 */
export function useMarketAmounts(accountId: string, worksiteId: string, enabled: boolean) {
  const settled = useAccessSettled();
  return useQuery({
    queryKey: contractKeys.amounts(accountId, worksiteId),
    queryFn: () => fetchAmounts(worksiteId),
    networkMode: 'online',
    gcTime: 60_000,
    // Never read again on coming back to the app alongside the rights (a 403 if budget:read fell meanwhile):
    // their reading turns `enabled` off, their answer on again — the stale amounts read then, once, if still allowed (as the web, #713).
    enabled: enabled && settled,
    refetchOnWindowFocus: false,
  });
}

/**
 * Along the road, where each layer was planned and where it is done (docs/02):
 * metres, no price. Online only, a minute in memory, never on the phone — the
 * figures move with every entry. `worksite:read` and `contract:read` on the
 * worksite, the route's rights.
 */
export function useLinearView(accountId: string, worksiteId: string, page: number) {
  return useQuery({
    queryKey: contractKeys.linear(accountId, worksiteId, page),
    queryFn: async () =>
      (await apiClient.get<ILinearView>(`/worksites/${encodeURIComponent(worksiteId)}/linear-view`, { params: { page, limit: LINEAR_PAGE_SIZE } })).data,
    // Offline, never asked: paused until the network is back.
    networkMode: 'online',
    gcTime: 60_000,
  });
}
