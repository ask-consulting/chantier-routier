'use client';

import { keepPreviousData, useInfiniteQuery, type QueryKey } from '@tanstack/react-query';
import type { Paginated } from './http-client';

/** A list read page after page: what `SeeMore` needs, and the rows read so far. */
export interface ListPages<T> {
  /** The rows of every page opened; `undefined` until the first one comes. */
  items: T[] | undefined;
  /** How many the server holds, opened or not. */
  total: number;
  isPending: boolean;
  /** The list itself could not be read — not only its next page. */
  isError: boolean;
  error: Error | null;
  /** The rows are those of the filter before, while the new ones come. */
  isPlaceholderData: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  moreFailed: boolean;
  loadMore: () => void;
}

/**
 * A paginated list, opened one page at a time. `fetchPage` gets `undefined`
 * for the first page. A write that invalidates the list's key reads again
 * every page opened, so a row changed on the third page is not left as it was.
 */
export function useListPages<T extends { id: string }>(
  queryKey: QueryKey,
  fetchPage: (page: number | undefined) => Promise<Paginated<T>>,
): ListPages<T> {
  const query = useInfiniteQuery({
    // Apart from the same list read in one call: the two are not stored alike.
    queryKey: [...queryKey, 'pages'],
    queryFn: ({ pageParam }) => fetchPage(pageParam === 1 ? undefined : pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => {
      const read = pages.reduce((count, page) => count + page.items.length, 0);
      // An empty page ends the list, whatever the total says.
      return last.items.length > 0 && read < last.total ? pages.length + 1 : undefined;
    },
    placeholderData: keepPreviousData,
  });

  const pages = query.data?.pages;
  // A row added meanwhile pushes another onto the next page: shown once.
  const items = pages && [...new Map(pages.flatMap((page) => page.items).map((item) => [item.id, item])).values()];
  const total = pages?.at(-1)?.total ?? 0;
  return {
    items,
    total,
    isPending: query.isPending,
    isError: query.isError && !query.isFetchNextPageError,
    error: query.error,
    isPlaceholderData: query.isPlaceholderData,
    // Under a new filter the library knows no next page yet: the button stays, closed, rather than blink.
    hasMore: query.hasNextPage || (query.isPlaceholderData && (items?.length ?? 0) < total),
    loadingMore: query.isFetchingNextPage,
    moreFailed: query.isFetchNextPageError,
    loadMore: () => void query.fetchNextPage(),
  };
}
