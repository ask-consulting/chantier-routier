import type { IMyReimbursements } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/http-client';

export const myReimbursementsKey = (accountId: string) => ['my-reimbursements', accountId] as const;

/**
 * What the company owes me, read online only: no amount read is kept on the
 * phone — not paused offline into a cache, and forgotten a minute after the
 * screen is left.
 */
export function useMyReimbursements(accountId: string) {
  return useQuery({
    queryKey: myReimbursementsKey(accountId),
    queryFn: async () => (await apiClient.get<IMyReimbursements>('/me/reimbursements')).data,
    networkMode: 'online',
    gcTime: 60_000,
  });
}
