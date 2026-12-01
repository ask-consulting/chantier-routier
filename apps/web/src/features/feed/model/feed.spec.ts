import { describe, expect, it } from 'vitest';
import { relativeTime } from '@/shared/lib/format';
import { likeCount, percent, postsFor, validateDraft } from './feed';
import { DEMO_POSTS, DEMO_WORKSITES } from './feed.demo';

describe('postsFor', () => {
  it('keeps every post when no worksite is selected, in their order', () => {
    expect(postsFor(DEMO_POSTS, null).map((post) => post.id)).toEqual(DEMO_POSTS.map((post) => post.id));
  });

  it("keeps only the selected worksite's posts", () => {
    const posts = postsFor(DEMO_POSTS, 'rr117');
    expect(posts.length).toBeGreaterThan(0);
    expect(posts.every((post) => post.worksiteId === 'rr117')).toBe(true);
  });

  it('returns a copy — sorting the result never reorders the source', () => {
    expect(postsFor(DEMO_POSTS, null)).not.toBe(DEMO_POSTS);
  });
});

describe('likeCount', () => {
  it("adds the reader's own like", () => {
    const post = DEMO_POSTS[0]!;
    expect(likeCount(post, false)).toBe(post.likes);
    expect(likeCount(post, true)).toBe(post.likes + 1);
  });
});

describe('percent', () => {
  it('rounds a share to a whole percent', () => {
    expect(percent(120, 200)).toBe(60);
    expect(percent(1, 3)).toBe(33);
  });

  it('caps at 100 when a delivery overshoots its plan, and gives 0 with no plan', () => {
    expect(percent(250, 200)).toBe(100);
    expect(percent(10, 0)).toBe(0);
  });
});

describe('relativeTime', () => {
  // \s, not a space: Intl puts a no-break space between the number and the unit.
  it('speaks in minutes, then hours, then days', () => {
    expect(relativeTime(12, 'fr')).toMatch(/12\smin/);
    expect(relativeTime(120, 'fr')).toMatch(/2\sh/);
    expect(relativeTime(3 * 24 * 60, 'fr')).toMatch(/3\sj/);
  });

  it('says « hier » rather than « il y a 1 jour »', () => {
    expect(relativeTime(24 * 60, 'fr')).toBe('hier');
  });

  it('never says « dans … » for a post whose clock ran ahead', () => {
    expect(relativeTime(-5, 'fr')).not.toMatch(/dans/);
  });

  it('writes Arabic in Arabic', () => {
    expect(relativeTime(120, 'ar')).not.toMatch(/h/);
  });
});

describe('the demonstration data', () => {
  it('only points at worksites that exist', () => {
    const ids = new Set(DEMO_WORKSITES.map((worksite) => worksite.id));
    expect(DEMO_POSTS.every((post) => ids.has(post.worksiteId))).toBe(true);
  });
});

describe('validateDraft', () => {
  const base = { worksiteId: 'rr117', text: '', photoCount: 0, progress: null };

  it('asks for a worksite first', () => {
    expect(validateDraft({ ...base, worksiteId: null, text: 'Fini' })).toBe('worksite');
  });

  it('refuses a post with neither words nor photos — blank space does not count', () => {
    expect(validateDraft({ ...base, text: '   ' })).toBe('empty');
  });

  it('accepts words alone, or a photo alone', () => {
    expect(validateDraft({ ...base, text: 'Coulage fini' })).toBeNull();
    expect(validateDraft({ ...base, photoCount: 1 })).toBeNull();
  });
});
