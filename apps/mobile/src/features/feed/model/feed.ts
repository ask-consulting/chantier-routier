import type { DemoPost } from '@/preview';

/** Every post, or one worksite's when its bubble is selected. */
export function postsFor(posts: readonly DemoPost[], worksiteId: string | null): DemoPost[] {
  return worksiteId ? posts.filter((post) => post.worksiteId === worksiteId) : [...posts];
}

/** The reader's own like is added to the count. */
export function likeCount(post: DemoPost, liked: boolean): number {
  return post.likes + (liked ? 1 : 0);
}

export interface PostDraft {
  worksiteId: string | null;
  text: string;
  photoCount: number;
}

export type DraftError = 'worksite' | 'empty';

export const DRAFT_ERRORS: Record<DraftError, string> = {
  worksite: 'Choisissez le chantier.',
  empty: 'Écrivez quelque chose ou ajoutez une photo.',
};

/** A post needs a worksite and something to say: words, a photo, or both. */
export function validateDraft(draft: PostDraft): DraftError | null {
  if (!draft.worksiteId) {
    return 'worksite';
  }
  if (draft.text.trim() === '' && draft.photoCount === 0) {
    return 'empty';
  }
  return null;
}

/** The steps a post can report on its task, in percent; 100 reads « Fini ». */
export const PROGRESS_STEPS = [25, 50, 70, 90, 100] as const;
