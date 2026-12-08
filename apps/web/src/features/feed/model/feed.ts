/**
 * The activity feed: what happened on the worksites, newest first.
 *
 * **No API yet.** These types describe what the screen needs, and the data comes
 * from `feed.demo.ts`. When the API grows a posts endpoint, the types move to
 * `@chantia/shared` (rule 4 of `docs/13`: no DTO declared twice) and the demo
 * file is replaced by a query — the screen should not have to change.
 */

/** Mirrors `Tone` from `shared/ui`: the colour of an avatar, carrying no meaning. */
export type FeedTone = 'info' | 'success' | 'signal' | 'neutral' | 'danger';

export interface FeedWorksite {
  id: string;
  name: string;
  /** Under a 64px bubble, the full name does not fit. */
  short: string;
  code: string;
  tone: FeedTone;
  progress: number;
  late: boolean;
  /** Something was posted since the reader last looked: the bubble gets a ring. */
  fresh: boolean;
}

export interface FeedAuthor {
  name: string;
  tone: FeedTone;
}

interface PostBase {
  id: string;
  worksiteId: string;
  author: FeedAuthor;
  minutesAgo: number;
  text: string;
  likes: number;
  comments: number;
}

export type FeedPost = PostBase &
  (
    | { kind: 'photo'; photoCaption: string }
    | { kind: 'attendance'; present: number; expected: number }
    | { kind: 'delivery'; material: string; received: number; planned: number; unit: string }
    | { kind: 'alert'; title: string }
  );

export interface FeedComment {
  id: string;
  author: FeedAuthor;
  minutesAgo: number;
  text: string;
  /** A reply sits under the comment before it, indented. */
  reply?: boolean;
  photoCaption?: string;
}

/** What the publish form sends — kept apart from `FeedPost` so the API can shape the rest. */
export interface PostDraft {
  worksiteId: string | null;
  text: string;
  photoCount: number;
  progress: number | null;
}

export type DraftError = 'worksite' | 'empty';

/** A post needs a worksite, and something to say: words, a photo, or both. */
export function validateDraft(draft: PostDraft): DraftError | null {
  if (!draft.worksiteId) {
    return 'worksite';
  }
  if (draft.text.trim() === '' && draft.photoCount === 0) {
    return 'empty';
  }
  return null;
}

export interface FeedTodo {
  id: string;
  who: FeedAuthor;
  text: string;
  action: 'validate' | 'review' | 'order';
}

/** Every post, or only one worksite's when a bubble is selected. */
export function postsFor(posts: readonly FeedPost[], worksiteId: string | null): FeedPost[] {
  return worksiteId ? posts.filter((post) => post.worksiteId === worksiteId) : [...posts];
}

/** The reader's own like is added to the count, so the number moves when they tap. */
export function likeCount(post: FeedPost, liked: boolean): number {
  return post.likes + (liked ? 1 : 0);
}

/** A share, 0–100, rounded. Never above 100: a delivery can exceed its plan. */
export function percent(part: number, whole: number): number {
  if (whole <= 0) {
    return 0;
  }
  return Math.min(100, Math.round((part / whole) * 100));
}
