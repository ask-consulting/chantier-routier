import { useQuery } from '@tanstack/react-query';
import { fetchWorksiteContract } from '@/features/worksites/api';
import { fromApiOrPhone, type Read } from '@/shared/offline/from-api-or-phone';
import { factsOf, type MarketFacts } from './model/facts';
import { keepFacts, readFacts } from './storage';

export const contractKeys = {
  facts: (accountId: string, worksiteId: string) => ['contract', 'facts', accountId, worksiteId] as const,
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
