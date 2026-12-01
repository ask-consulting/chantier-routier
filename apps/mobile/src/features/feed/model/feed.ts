import type { DemoPost } from '@/demo';

/** Every post, or one worksite's when its bubble is selected. */
export function postsFor(posts: readonly DemoPost[], worksiteId: string | null): DemoPost[] {
  return worksiteId ? posts.filter((post) => post.worksiteId === worksiteId) : [...posts];
}

/** The reader's own like is added to the count. */
export function likeCount(post: DemoPost, liked: boolean): number {
  return post.likes + (liked ? 1 : 0);
}
