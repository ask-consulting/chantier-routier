import { ACTIVITY_PAGE, withFreshFirstPage, type ActivityPages, type IActivityPage } from '@chantia/shared';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/http-client';

export const activityKey = (accountId: string, worksiteId: string) => ['activity', accountId, worksiteId] as const;

async function fetchActivity(worksiteId: string, cursor: string | null): Promise<IActivityPage> {
  const params = cursor === null ? { limit: ACTIVITY_PAGE.defaultLimit } : { limit: ACTIVITY_PAGE.defaultLimit, cursor };
  return (await apiClient.get<IActivityPage>(`/worksites/${encodeURIComponent(worksiteId)}/activity`, { params })).data;
}

/**
 * The feed, page by page back in time — read online only: names and the
 * site's state are not kept on the phone, not paused offline into a cache,
 * and forgotten a minute after the tab is left. Read again only when asked.
 */
export function useActivity(accountId: string, worksiteId: string) {
  return useInfiniteQuery({
    queryKey: activityKey(accountId, worksiteId),
    queryFn: ({ pageParam }) => fetchActivity(worksiteId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    networkMode: 'online',
    gcTime: 60_000,
    staleTime: Infinity,
  });
}

/** « Actualiser »: the newest page read again, folded in by `withFreshFirstPage` (docs/26 §4). */
export function useRefreshActivity(accountId: string, worksiteId: string) {
  const queryClient = useQueryClient();
  return async () => {
    const fresh = await fetchActivity(worksiteId, null);
    queryClient.setQueryData<ActivityPages>(activityKey(accountId, worksiteId), (old) => withFreshFirstPage(old, fresh));
  };
}
