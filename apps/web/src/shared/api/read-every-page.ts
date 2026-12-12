import type { Paginated } from './http-client';

/** The most rows the API gives in one page. */
const PAGE_SIZE_MAX = 100;

/** Every row of a route that has no « all at once »: its pages, one after the other. */
export async function readEveryPage<T>(fetchPage: (page: number, limit: number) => Promise<Paginated<T>>): Promise<Paginated<T>> {
  const items: T[] = [];
  for (let page = 1; ; page += 1) {
    const read = await fetchPage(page, PAGE_SIZE_MAX);
    items.push(...read.items);
    if (read.items.length === 0 || items.length >= read.total) {
      return { items, total: read.total, page: 1, limit: items.length };
    }
  }
}
