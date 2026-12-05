import type { IMyWorksite } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { fromApiOrPhone, type Read } from '@/shared/offline/from-api-or-phone';
import { fetchWorksite, fetchWorksiteCosts, fetchWorksites, worksiteKeys } from './api';
import { kept, keepWorksite, keepWorksiteList, readWorksite, readWorksiteList } from './storage';

export function useWorksites(accountId: string) {
  return useQuery({
    queryKey: worksiteKeys.list(accountId),
    queryFn: (): Promise<Read<IMyWorksite[]>> =>
      fromApiOrPhone(fetchWorksites, (list) => keepWorksiteList(accountId, list), (list) => list.map(kept), () => readWorksiteList(accountId)),
    networkMode: 'always',
  });
}

export function useWorksite(accountId: string, id: string) {
  return useQuery({
    queryKey: worksiteKeys.one(accountId, id),
    queryFn: (): Promise<Read<IMyWorksite>> =>
      fromApiOrPhone(() => fetchWorksite(id), (worksite) => keepWorksite(accountId, worksite), kept, () => readWorksite(accountId, id)),
    networkMode: 'always',
  });
}

/**
 * The costs: online only, in memory a minute after the screen closes, never on
 * the phone. Not asked at all without `budget:read` on the worksite.
 */
export function useWorksiteCosts(accountId: string, id: string, allowed: boolean) {
  return useQuery({
    queryKey: worksiteKeys.costs(accountId, id),
    queryFn: () => fetchWorksiteCosts(id),
    enabled: allowed,
    networkMode: 'online',
    gcTime: 60_000,
  });
}
