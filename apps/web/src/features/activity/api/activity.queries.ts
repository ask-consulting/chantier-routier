import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import type { IActivityPage } from '@chantia/shared';
import { withFreshFirstPage } from '../model/pages';
import { fetchActivity } from './activity.api';

export const activityKey = (worksiteId: string) => ['activity', worksiteId] as const;

/** The feed, page by page going back in time; read again only when asked (`useRefreshActivity`), never by itself in a loop. */
export function useActivity(worksiteId: string) {
  return useInfiniteQuery({
    queryKey: activityKey(worksiteId),
    queryFn: ({ pageParam }) => fetchActivity(worksiteId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  });
}

/** « Actualiser »: the newest page read again, put before what is there by `withFreshFirstPage`. */
export function useRefreshActivity(worksiteId: string) {
  const queryClient = useQueryClient();
  return async () => {
    const fresh = await fetchActivity(worksiteId, null);
    queryClient.setQueryData<InfiniteData<IActivityPage, string | null>>(activityKey(worksiteId), (old) => withFreshFirstPage(old, fresh));
  };
}
