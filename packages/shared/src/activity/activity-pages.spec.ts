import { describe, expect, it } from 'vitest';
import type { IActivityItemReceived, IActivityPage } from '../interfaces/activity.interface';
import { withFreshFirstPage } from './activity-pages';

const ev = (id: string) => ({ id }) as IActivityItemReceived;
const page = (ids: string[], nextCursor: string | null = null): IActivityPage => ({ items: ids.map(ev), nextCursor, trackedSince: '2026-12-01' });
const ids = (pages: IActivityPage[]) => pages.flatMap((one) => one.items.map((item) => item.id));

describe('the feed read again from its newest page', () => {
  it('reaching what was the newest: the new events first, the rest kept, each event once', () => {
    const old = { pages: [page(['c', 'b'], 'k1'), page(['a'])], pageParams: [null, 'k1'] };
    const merged = withFreshFirstPage(old, page(['e', 'd', 'c'], 'k2'));
    expect(ids(merged.pages)).toEqual(['e', 'd', 'c', 'b', 'a']);
    // Folded into the old first page, its cursor kept: one page for one param, as a refetch reads them again.
    expect(merged.pages).toHaveLength(merged.pageParams.length);
    expect(merged.pageParams).toEqual([null, 'k1']);
    expect(merged.pages[0]!.nextCursor).toBe('k1');
  });

  it('past it — more new events than a page — starts again from that page alone: never a hole', () => {
    const old = { pages: [page(['c', 'b'], 'k1'), page(['a'])], pageParams: [null, 'k1'] };
    const merged = withFreshFirstPage(old, page(['g', 'f'], 'k3'));
    expect(ids(merged.pages)).toEqual(['g', 'f']);
    expect(merged.pageParams).toEqual([null]);
    expect(merged.pages[0]!.nextCursor).toBe('k3');
  });

  it('nothing read before, or an empty feed: the new page alone', () => {
    expect(ids(withFreshFirstPage(undefined, page(['a'])).pages)).toEqual(['a']);
    expect(ids(withFreshFirstPage({ pages: [page([])], pageParams: [null] }, page(['a'])).pages)).toEqual(['a']);
  });
});
