'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Avatar, Card, EmptyState } from '@/shared/ui';
import { relativeTime } from '@/shared/lib/format';
import { cn } from '@/shared/lib/cn';
import {
  DEMO_NOTIFICATIONS,
  filterNotifications,
  splitByRead,
  type AppNotification,
  type NotificationFilter,
} from '../model/notifications';

const FILTERS: NotificationFilter[] = ['all', 'todo', 'alerts'];

/**
 * Notifications, the newest first, unread on a tinted row with a dot.
 *
 * Each one is a link to what it is about; tapping it marks it read. The ones
 * that ask for something — a roll call to validate, an advance to look at —
 * say so on a button, so the list doubles as a to-do.
 */
export function NotificationsPage() {
  const t = useTranslations('notifications');
  const locale = useLocale();
  const [items, setItems] = useState<AppNotification[]>(() => [...DEMO_NOTIFICATIONS]);
  const [filter, setFilter] = useState<NotificationFilter>('all');

  const markRead = (id: string) =>
    setItems((current) => current.map((item) => (item.id === id ? { ...item, read: true } : item)));
  const { unread, read } = splitByRead(filterNotifications(items, filter));

  const row = (item: AppNotification) => (
    <li key={item.id}>
      <Link
        href={item.href}
        onClick={() => markRead(item.id)}
        className={cn(
          'flex items-start gap-3 px-4 py-3 transition-colors hover:bg-surface-muted',
          !item.read && 'bg-primary-subtle/60',
        )}
      >
        <Avatar name={item.who} tone={item.tone} size="lg" decorative />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span>
            <span className="font-semibold">{item.who}</span> {item.text}
          </span>
          <span className={cn('text-sm', item.read ? 'text-fg-muted' : 'font-medium text-primary-on-subtle')}>
            {relativeTime(item.minutesAgo, locale)}
          </span>
          {item.action && (
            <span className="mt-1 inline-flex h-8 w-fit items-center rounded-control bg-primary px-3 text-sm font-semibold text-fg-on-accent">
              {t(`action.${item.action}`)}
            </span>
          )}
        </span>
        {!item.read && (
          <span className="mt-4 size-2.5 shrink-0 rounded-full bg-primary">
            <span className="sr-only">{t('unread')}</span>
          </span>
        )}
      </Link>
    </li>
  );

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
        <button
          type="button"
          onClick={() => setItems((current) => current.map((item) => ({ ...item, read: true })))}
          disabled={unread.length === 0}
          className="whitespace-nowrap text-sm font-semibold text-primary disabled:text-fg-subtle"
        >
          {t('markAllRead')}
        </button>
      </div>
      <p className="text-xs text-fg-muted">{t('demoNotice')}</p>

      <div className="flex gap-2">
        {FILTERS.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            className={cn(
              'h-9 rounded-full px-4 text-sm font-semibold transition-colors',
              filter === key ? 'bg-primary text-fg-on-accent' : 'bg-surface-muted text-fg-muted hover:text-fg',
            )}
          >
            {t(`filter.${key}`)}
          </button>
        ))}
      </div>

      {unread.length + read.length === 0 ? (
        <EmptyState title={t('empty')} />
      ) : (
        <Card className="overflow-hidden py-1">
          {unread.length > 0 && (
            <section aria-labelledby="notifications-new">
              <h2 id="notifications-new" className="px-4 pt-3 pb-1 font-semibold">
                {t('new')}
              </h2>
              <ul>{unread.map(row)}</ul>
            </section>
          )}
          {read.length > 0 && (
            <section aria-labelledby="notifications-earlier">
              <h2 id="notifications-earlier" className="px-4 pt-3 pb-1 font-semibold">
                {t('earlier')}
              </h2>
              <ul>{read.map(row)}</ul>
            </section>
          )}
        </Card>
      )}
    </div>
  );
}
