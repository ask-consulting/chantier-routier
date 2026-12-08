'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Avatar, Card } from '@/shared/ui';
import { CommentIcon, DeliveryIcon, LikeIcon, PhotoIcon, WarningIcon } from '@/shared/lib/icons';
import { cn } from '@/shared/lib/cn';
import { relativeTime } from '@/shared/lib/format';
import { likeCount, percent, type FeedPost } from '../model/feed';

export interface PostCardProps {
  post: FeedPost;
  worksiteName: string;
  liked: boolean;
  onToggleLike: () => void;
  onOpenWorksite: () => void;
  /** Where « Commenter » leads. Absent on the post's own page, where the comments already are. */
  commentHref?: string;
}

/**
 * One post of the feed: who, where, when, what — then whatever the post carries.
 *
 * Four kinds, one card. A photo, a morning roll call, a delivery and an alert
 * all share the header and the like/comment row; only the middle changes. Giving
 * each its own card would make the feed look like four products stitched
 * together, which is exactly what a feed is supposed to hide.
 */
export function PostCard({
  post,
  worksiteName,
  liked,
  onToggleLike,
  onOpenWorksite,
  commentHref,
}: PostCardProps) {
  const t = useTranslations('feed');
  const locale = useLocale();
  const titleId = `post-${post.id}`;

  return (
    <Card className="overflow-hidden">
      <article aria-labelledby={titleId} className="flex flex-col gap-3 pt-4">
        <header className="flex items-center gap-3 px-4">
          <Avatar name={post.author.name} tone={post.author.tone} decorative />
          <div className="min-w-0">
            <p id={titleId} className="font-semibold">
              {post.author.name}
            </p>
            <p className="text-sm text-fg-muted">
              <button
                type="button"
                onClick={onOpenWorksite}
                className="font-medium text-primary hover:underline"
              >
                {worksiteName}
              </button>
              {' · '}
              <time>{relativeTime(post.minutesAgo, locale)}</time>
            </p>
          </div>
        </header>

        {post.kind === 'alert' && (
          <p className="mx-4 flex items-start gap-2.5 rounded-surface bg-danger-subtle px-3 py-2.5 text-sm font-medium text-danger-on-subtle">
            <WarningIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            {post.title}
          </p>
        )}

        <p className="px-4">{post.text}</p>

        {post.kind === 'photo' && (
          // A grey placeholder, labelled: the API does not store photos yet, and
          // a stock picture of a road would be a lie about this worksite.
          <figure className="m-0 grid h-60 place-items-center bg-surface-muted text-sm text-fg-muted">
            <span className="flex flex-col items-center gap-1.5">
              <PhotoIcon className="size-8" aria-hidden />
              <figcaption>{t('photo', { caption: post.photoCaption })}</figcaption>
            </span>
          </figure>
        )}

        {post.kind === 'attendance' && (
          <div className="mx-4 flex items-center justify-between gap-3 rounded-surface bg-primary-subtle p-3 text-primary-on-subtle">
            <span className="text-sm font-medium">{t('attendanceLabel')}</span>
            <span className="text-end">
              <span className="block text-xl font-semibold tabular-nums">
                {post.present} / {post.expected}
              </span>
              <span className="text-xs">{t('present')}</span>
            </span>
          </div>
        )}

        {post.kind === 'delivery' && (
          <div className="mx-4 flex flex-col gap-2 rounded-surface bg-signal-subtle p-3 text-signal-on-subtle">
            <span className="flex items-center gap-2.5 text-sm font-semibold">
              <DeliveryIcon className="size-5 shrink-0" aria-hidden />
              {t('delivery', {
                material: post.material,
                received: post.received,
                planned: post.planned,
                unit: post.unit,
              })}
            </span>
            <span
              role="progressbar"
              aria-label={post.material}
              aria-valuenow={percent(post.received, post.planned)}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-2 overflow-hidden rounded-full bg-surface-raised"
            >
              <span
                className="block h-full rounded-full bg-signal"
                style={{ width: `${percent(post.received, post.planned)}%` }}
              />
            </span>
          </div>
        )}

        <div className="flex justify-between px-4 text-sm text-fg-muted">
          <span>{t('likes', { count: likeCount(post, liked) })}</span>
          <span>{t('comments', { count: post.comments })}</span>
        </div>

        <div className={cn('mx-4 grid border-t border-border', commentHref ? 'grid-cols-2' : 'grid-cols-1')}>
          <button
            type="button"
            aria-pressed={liked}
            onClick={onToggleLike}
            className={cn(
              'flex h-11 items-center justify-center gap-2 text-sm font-semibold transition-colors hover:bg-surface-muted',
              liked ? 'text-primary' : 'text-fg-muted',
            )}
          >
            <LikeIcon className={cn('size-5', liked && 'fill-current')} aria-hidden />
            {t('like')}
          </button>
          {/* On the post's own page there is no « Commenter »: the box to
            * write in is right below, and the count is already on the left. */}
          {commentHref && (
            <Link
              href={commentHref}
              className="flex h-11 items-center justify-center gap-2 text-sm font-semibold text-fg-muted transition-colors hover:bg-surface-muted"
            >
              <CommentIcon className="size-5" aria-hidden />
              {t('comment')}
            </Link>
          )}
        </div>
      </article>
    </Card>
  );
}
