'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Avatar, Badge, Button, Card } from '@/shared/ui';
import { AttendanceIcon, CloseIcon, ExpenseIcon, PhotoIcon } from '@/shared/lib/icons';
import { cn } from '@/shared/lib/cn';
import { useSession } from '@/features/auth';
import { postsFor } from '../model/feed';
import { DEMO_POSTS, DEMO_TODOS, DEMO_WORKSITES } from '../model/feed.demo';
import { PostCard } from './post-card';

export interface FeedPageProps {
  /** Opens the « add » sheet the route owns — the composer is one of its doors. */
  onCompose?: () => void;
}

/**
 * The home page: what happened on the worksites, newest first.
 *
 * Built like the feeds people already know how to read without being taught:
 * a row of round worksites at the top, a box to post into, then cards. A bubble
 * narrows the feed to one worksite — tapping it again, or the chip that appears,
 * widens it back. On a wide screen a column on the side lists what is waiting
 * for the reader and how far each worksite has come.
 */
export function FeedPage({ onCompose }: FeedPageProps) {
  const t = useTranslations('feed');
  const { user } = useSession();
  const [worksiteId, setWorksiteId] = useState<string | null>(null);
  const [liked, setLiked] = useState<ReadonlySet<string>>(() => new Set());

  const posts = postsFor(DEMO_POSTS, worksiteId);
  const selected = DEMO_WORKSITES.find((worksite) => worksite.id === worksiteId);
  const nameOf = (id: string) => DEMO_WORKSITES.find((worksite) => worksite.id === id)?.name ?? '';
  const fullName = user ? `${user.firstName} ${user.lastName}` : '';

  const toggleLike = (id: string) =>
    setLiked((current) => {
      const next = new Set(current);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });

  return (
    <div className="flex flex-col gap-6 xl:flex-row xl:items-start xl:justify-center">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-3 xl:mx-0">
        <p className="text-xs text-fg-muted">{t('demoNotice')}</p>

        <Card>
          <ul aria-label={t('worksites')} className="flex gap-3.5 overflow-x-auto px-4 py-3">
            {DEMO_WORKSITES.map((worksite) => {
              const on = worksite.id === worksiteId;
              return (
                <li key={worksite.id} className="shrink-0">
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => setWorksiteId(on ? null : worksite.id)}
                    className="flex w-18 flex-col items-center gap-1.5"
                  >
                    <span
                      className={cn(
                        'grid size-17 place-items-center rounded-full border-3 p-0.5',
                        on ? 'border-primary' : worksite.fresh ? 'border-primary/60' : 'border-border-strong',
                      )}
                    >
                      <Avatar
                        name={worksite.name}
                        label={worksite.code}
                        tone={worksite.tone}
                        size="lg"
                        decorative
                        className="size-full"
                      />
                    </span>
                    <span className={cn('w-18 truncate text-center text-xs', on ? 'font-semibold' : 'text-fg-muted')}>
                      {worksite.short}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>

        <Card className="flex flex-col gap-3 p-4">
          <div className="flex items-center gap-3">
            <Avatar name={fullName} decorative />
            <button
              type="button"
              onClick={onCompose}
              className="h-10 min-w-0 flex-1 truncate rounded-full border border-border-strong bg-surface px-4 text-start text-fg-muted transition-colors hover:bg-surface-muted"
            >
              {t('composer')}
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Button variant="ghost" onClick={onCompose} className="bg-surface-muted px-2 text-fg">
              <PhotoIcon className="size-4 shrink-0 text-success" aria-hidden />
              {t('photoAction')}
            </Button>
            <Button variant="ghost" onClick={onCompose} className="bg-surface-muted px-2 text-fg">
              <AttendanceIcon className="size-4 shrink-0 text-primary" aria-hidden />
              {t('attendanceAction')}
            </Button>
            <Button variant="ghost" onClick={onCompose} className="bg-surface-muted px-2 text-fg">
              <ExpenseIcon className="size-4 shrink-0 text-signal-on-subtle" aria-hidden />
              {t('expenseAction')}
            </Button>
          </div>
        </Card>

        {selected && (
          <div className="flex items-center gap-2">
            <span className="text-sm text-fg-muted">{t('filteredBy')}</span>
            <button
              type="button"
              onClick={() => setWorksiteId(null)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary-subtle px-3 text-sm font-semibold text-primary-on-subtle"
            >
              {selected.name}
              <CloseIcon className="size-3.5" aria-hidden />
              <span className="sr-only">{t('clearFilter')}</span>
            </button>
          </div>
        )}

        <section aria-label={t('title')} className="flex flex-col gap-3">
          {posts.length === 0 ? (
            <Card className="p-8 text-center text-fg-muted">{t('empty')}</Card>
          ) : (
            posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                worksiteName={nameOf(post.worksiteId)}
                liked={liked.has(post.id)}
                onToggleLike={() => toggleLike(post.id)}
                onOpenWorksite={() => setWorksiteId(post.worksiteId)}
                commentHref={`/posts/${post.id}`}
              />
            ))
          )}
        </section>
      </div>

      <aside aria-label={t('aside')} className="hidden w-80 shrink-0 flex-col gap-4 xl:flex">
        <Card className="flex flex-col gap-3 p-4">
          <h2 className="font-semibold">{t('todoTitle')}</h2>
          <ul className="flex flex-col">
            {DEMO_TODOS.map((todo) => (
              <li key={todo.id} className="flex items-center gap-3 border-t border-border py-2.5">
                <Avatar name={todo.who.name} tone={todo.who.tone} size="sm" decorative />
                <span className="min-w-0 flex-1 text-sm">{todo.text}</span>
                <Button size="sm" variant="primary">
                  {t(`todoAction.${todo.action}`)}
                </Button>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="flex flex-col gap-3 p-4">
          <h2 className="font-semibold">{t('progressTitle')}</h2>
          <ul className="flex flex-col gap-3">
            {DEMO_WORKSITES.map((worksite) => (
              <li key={worksite.id} className="flex flex-col gap-1.5">
                <span className="flex items-center justify-between gap-2 text-sm">
                  <span className="font-medium">{worksite.name}</span>
                  {worksite.late ? (
                    <Badge tone="danger" dot>
                      {t('late')}
                    </Badge>
                  ) : (
                    <span className="font-semibold tabular-nums">{worksite.progress} %</span>
                  )}
                </span>
                <span className="h-1.5 overflow-hidden rounded-full bg-surface-muted" aria-hidden>
                  <span
                    className={cn('block h-full rounded-full', worksite.late ? 'bg-danger' : 'bg-primary')}
                    style={{ width: `${worksite.progress}%` }}
                  />
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </aside>
    </div>
  );
}
