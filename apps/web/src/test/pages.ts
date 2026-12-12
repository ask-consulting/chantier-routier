import type MockAdapter from 'axios-mock-adapter';

/** A route that answers like the API: 20 rows a page, the page asked for. */
export function replyByPage(mock: MockAdapter, route: string, rows: () => { id: string }[]): void {
  mock.onGet(new RegExp(`^${route}(\\?|$)`)).reply((config) => {
    const query = new URL(config.url!, 'http://api').searchParams;
    const page = Number(query.get('page') ?? 1);
    const all = rows();
    return [200, { items: all.slice((page - 1) * 20, page * 20), total: all.length, page, limit: 20 }];
  });
}

/** `count` rows made from one: row 1 to row `count`. */
export const manyOf = <T extends { id: string }>(count: number, row: (n: number) => T): T[] =>
  Array.from({ length: count }, (_, index) => row(index + 1));
