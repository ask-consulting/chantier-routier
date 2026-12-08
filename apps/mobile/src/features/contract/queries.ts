import type { IWorksiteContractAmounts } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/http-client';
import { fetchWorksiteContract } from '@/features/worksites/api';
import { fromApiOrPhone, type Read } from '@/shared/offline/from-api-or-phone';
import { factsOf, type MarketFacts } from './model/facts';
import { keepFacts, readFacts } from './storage';

export const contractKeys = {
  facts: (accountId: string, worksiteId: string) => ['contract', 'facts', accountId, worksiteId] as const,
  amounts: (accountId: string, worksiteId: string) => ['contract', 'amounts', accountId, worksiteId] as const,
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
  return useQuery({
    queryKey: contractKeys.amounts(accountId, worksiteId),
    queryFn: () => fetchAmounts(worksiteId),
    networkMode: 'online',
    gcTime: 60_000,
    enabled,
  });
}
