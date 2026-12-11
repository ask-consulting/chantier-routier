import { keep, read } from '@/shared/offline/device-store';
import { SHELVES } from '@/shared/offline/kept-under-rights';
import { isKeptFacts, type MarketFacts } from './model/facts';

const factsName = (worksiteId: string) => `${SHELVES.contractFacts}${worksiteId}`;

/** By account, seven days at most, gone when the account leaves: the device store's rules. */
export const keepFacts = (accountId: string, worksiteId: string, facts: MarketFacts | null) => keep(accountId, factsName(worksiteId), facts);

export async function readFacts(accountId: string, worksiteId: string) {
  const stored = await read<unknown>(accountId, factsName(worksiteId));
  return stored && isKeptFacts(stored.value) ? { savedAt: stored.savedAt, value: stored.value } : null;
}
