'use client';

import { useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Avatar, Button, ButtonLink, Card, EmptyState } from '@/shared/ui';
import { BackIcon, PhotoIcon } from '@/shared/lib/icons';
import { cn } from '@/shared/lib/cn';
import { useSession } from '@/features/auth';
import { relativeTime } from '@/shared/lib/format';
import type { FeedComment } from '../model/feed';
import { DEMO_COMMENTS, DEMO_POSTS, DEMO_WORKSITES } from '../model/feed.demo';
import { PostCard } from './post-card';

/**
 * One post and its conversation.
 *
 * Comments are bubbles, replies indented under the one they answer, each with
 * its time and the two things you can do to it. The box to write sits at the
 * bottom, where the thumb is. What is written here stays on this page until it
 * is reloaded: there is no API to keep it yet.
 */
export function PostPage({ postId }: { postId: string }) {
  const t = useTranslations('feed');
  const locale = useLocale();
  const { user } = useSession();
  const post = DEMO_POSTS.find((candidate) => candidate.id === postId);
  const [liked, setLiked] = useState(false);
  const [written, setWritten] = useState<FeedComment[]>([]);
  const [draft, setDraft] = useState('');

  if (!post) {
    return (
      <EmptyState
        title={t('postNotFound')}
        action={<ButtonLink href="/feed">{t('backToFeed')}</ButtonLink>}
      />
    );
  }

  const fullName = user ? `${user.firstName} ${user.lastName}` : '';
  const comments = [...(DEMO_COMMENTS[post.id] ?? []), ...written];
  const worksiteName = DEMO_WORKSITES.find((worksite) => worksite.id === post.worksiteId)?.name ?? '';

  const send = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text) {
      return;
    }
    setWritten((current) => [
      ...current,
      { id: `new-${current.length}`, author: { name: fullName, tone: 'info' }, minutesAgo: 0, text },
    ]);
    setDraft('');
  };

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
      <div>
        <ButtonLink href="/feed" variant="ghost" size="sm" className="-ms-3">
          <BackIcon className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
          {t('backToFeed')}
        </ButtonLink>
      </div>

      <PostCard
        post={{ ...post, comments: comments.length }}
        worksiteName={worksiteName}
        liked={liked}
        onToggleLike={() => setLiked((current) => !current)}
        onOpenWorksite={() => undefined}
      />

      <Card className="flex flex-col gap-4 p-4">
        <h2 className="font-semibold">{t('comments', { count: comments.length })}</h2>
        <ul className="flex flex-col gap-3.5">
          {comments.map((comment) => (
            <li key={comment.id} className={cn('flex gap-2', comment.reply && 'ms-11')}>
              <Avatar
                name={comment.author.name}
                tone={comment.author.tone}
                size={comment.reply ? 'sm' : 'md'}
                decorative
              />
              <div className="flex min-w-0 flex-col gap-1">
                <div className="rounded-2xl bg-surface-muted px-3 py-2">
                  <p className="text-sm font-semibold">{comment.author.name}</p>
                  <p>{comment.text}</p>
                </div>
                {comment.photoCaption && (
                  <div className="flex h-28 w-44 items-end gap-1.5 rounded-xl bg-surface-muted p-2 text-xs text-fg-muted">
                    <PhotoIcon className="size-4 shrink-0" aria-hidden />
                    {t('photo', { caption: comment.photoCaption })}
                  </div>
                )}
                <p className="px-3 text-xs text-fg-muted">
                  <time>{relativeTime(comment.minutesAgo, locale)}</time>
                </p>
              </div>
            </li>
          ))}
        </ul>

        <form onSubmit={send} className="flex items-center gap-2 border-t border-border pt-3">
          <Avatar name={fullName} size="sm" decorative />
          <label htmlFor="comment-draft" className="sr-only">
            {t('writeComment')}
          </label>
          <input
            id="comment-draft"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={t('writeComment')}
            className="h-10 min-w-0 flex-1 rounded-full bg-surface-muted px-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <Button type="submit" variant="primary" size="sm" disabled={draft.trim() === ''}>
            {t('send')}
          </Button>
        </form>
      </Card>
    </div>
  );
}
