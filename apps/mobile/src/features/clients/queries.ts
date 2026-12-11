import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useForgetWhenDenied } from '@/shared/lib/use-forget-when-denied';
import { fetchClient, fetchClients } from './api';

/** Every client query of the account: the list, its searches, each client opened. */
export const clientsKey = (accountId: string) => ['clients', accountId] as const;

/**
 * The company's clients, page after page as the API cuts them — online only:
 * no shelf, no `keep`; in memory a minute after the screen. The whole cache
 * goes with the account (`sessionEnded`).
 */
export function useClients(accountId: string, search: string, allowed: boolean) {
  useForgetWhenDenied(clientsKey(accountId), allowed);
  return useInfiniteQuery({
    queryKey: [...clientsKey(accountId), search.trim()],
    queryFn: ({ pageParam, signal }) => fetchClients(search, pageParam, signal),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.more ? last.page + 1 : undefined),
    enabled: allowed && Boolean(accountId),
    networkMode: 'always',
    gcTime: 60_000,
  });
}

/** One client's contacts, online only — those of a worksite's client are kept by its own screen. */
export function useClient(accountId: string, clientId: string, allowed: boolean) {
  useForgetWhenDenied(clientsKey(accountId), allowed);
  return useQuery({
    queryKey: [...clientsKey(accountId), 'one', clientId],
    queryFn: ({ signal }) => fetchClient(clientId, signal),
    enabled: allowed && Boolean(accountId),
    networkMode: 'always',
    gcTime: 60_000,
  });
}
