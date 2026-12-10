import type { IActivityPage } from '@chantia/shared';

export interface ActivityPages {
  pages: IActivityPage[];
  pageParams: (string | null)[];
}

/**
 * The feed read again from its newest page (docs/26 §4): the pages after it
 * are kept only when the new first page reaches what was the newest — then
 * nothing is missing between them, and an event on both is shown once. Past
 * it (more new events than a page holds), the feed starts again from that one
 * page: never a hole between the new and the old.
 */
export function withFreshFirstPage(old: ActivityPages | undefined, fresh: IActivityPage): ActivityPages {
  const newest = old?.pages[0]?.items[0]?.id;
  if (!old || newest === undefined || !fresh.items.some((item) => item.id === newest)) {
    return { pages: [fresh], pageParams: [null] };
  }
  const seen = new Set(fresh.items.map((item) => item.id));
  const rest = old.pages.map((page) => ({ ...page, items: page.items.filter((item) => !seen.has(item.id)) }));
  return { pages: [fresh, ...rest], pageParams: old.pageParams };
}
