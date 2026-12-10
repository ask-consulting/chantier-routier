import type { IActivityPage } from '../interfaces/activity.interface';

/** The feed's pages as TanStack's `InfiniteData` holds them — structural, so shared needs no TanStack. */
export interface ActivityPages {
  pages: IActivityPage[];
  pageParams: (string | null)[];
}

/**
 * The feed read again from its newest page (docs/26 §4). When the new page
 * reaches what was the newest, it is folded into the old first page: the new
 * events first, each event once, and the old first page's cursor kept — so
 * the pages after it follow on, and `pages` and `pageParams` stay one for one,
 * as TanStack reads them again on a refetch. Past it (more new events than a
 * page holds), the feed starts again from that one page: never a hole between
 * the new and the old.
 */
export function withFreshFirstPage(old: ActivityPages | undefined, fresh: IActivityPage): ActivityPages {
  const first = old?.pages[0];
  const newest = first?.items[0]?.id;
  if (!old || !first || newest === undefined || !fresh.items.some((item) => item.id === newest)) {
    return { pages: [fresh], pageParams: [null] };
  }
  const seen = new Set(fresh.items.map((item) => item.id));
  const folded: IActivityPage = { ...fresh, items: [...fresh.items, ...first.items.filter((item) => !seen.has(item.id))], nextCursor: first.nextCursor };
  return { pages: [folded, ...old.pages.slice(1)], pageParams: old.pageParams };
}
