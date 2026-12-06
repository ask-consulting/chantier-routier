import { useQuery } from '@tanstack/react-query';
import { fetchWorkerMonth } from './api';

/**
 * Online only, and nothing on the phone: no copy is kept, the cache forgets
 * it a minute after the screen closes, and it is keyed on the account so
 * another one never reads it.
 */
export function useWorkerMonth(accountId: string, worksiteId: string, workerId: string, month: string) {
  return useQuery({
    queryKey: ['worker-month', accountId, worksiteId, workerId, month],
    queryFn: () => fetchWorkerMonth(worksiteId, workerId, month),
    networkMode: 'online',
    gcTime: 60_000,
    // Nobody signed in yet: nothing is asked.
    enabled: accountId !== '',
  });
}
