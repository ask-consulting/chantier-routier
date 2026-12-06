import { POSTS, WORKSITES } from '@/preview';
import { likeCount, postsFor } from './feed/model/feed';

describe('feed', () => {
  it("keeps every post, or one worksite's", () => {
    expect(postsFor(POSTS, null)).toHaveLength(POSTS.length);
    expect(postsFor(POSTS, 'villa').every((post) => post.worksiteId === 'villa')).toBe(true);
  });

  it("counts the reader's like", () => {
    expect(likeCount(POSTS[0]!, true)).toBe(POSTS[0]!.likes + 1);
  });

  it('only points at worksites that exist', () => {
    const ids = new Set(WORKSITES.map((worksite) => worksite.id));
    expect(POSTS.every((post) => ids.has(post.worksiteId))).toBe(true);
  });
});
