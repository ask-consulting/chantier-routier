'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Avatar, Badge, Dialog, Skeleton, toneFor } from '@/shared/ui';
import { CheckIcon, ChevronDownIcon, SearchIcon, SettingsIcon, WorksiteIcon } from '@/shared/lib/icons';
import { cn } from '@/shared/lib/cn';
import { matchesWorksite } from '../model/current-worksite';
import { useCurrentWorksite } from '../model/current-worksite-provider';
import { HEALTH_TONE } from '../model/my-worksites';

export interface WorksiteSwitcherProps {
  /** `bar`: the phone's top bar, the list rises from the bottom. `rail`: the desktop menu. */
  variant: 'bar' | 'rail';
  /** The rail folded to its icons: the worksite's face alone. */
  collapsed?: boolean;
}

/**
 * The current worksite, and the way to another — like switching from one's
 * profile to a page one runs on a social network. One tap shows the worksites
 * the reader works on; one more, and the whole interface is about that one.
 */
export function WorksiteSwitcher({ variant, collapsed = false }: WorksiteSwitcherProps) {
  const t = useTranslations('currentWorksite');
  const tHealth = useTranslations('myWorksites.health');
  const { worksite, worksites, id, isPending, select } = useCurrentWorksite();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  // The name is known from the list before the worksite's own figures arrive.
  const name = worksite?.name ?? worksites.find((entry) => entry.id === id)?.name;

  if (isPending && !name) {
    return <Skeleton className={cn('h-12 rounded-full', variant === 'rail' && !collapsed && 'w-full')} />;
  }

  const shown = worksites.filter((entry) => matchesWorksite(entry, query));
  const close = () => {
    setOpen(false);
    setQuery('');
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={name ? t('switchFrom', { name }) : t('switch')}
        title={collapsed ? name : undefined}
        className={cn(
          'flex min-w-0 items-center gap-2.5 text-start transition-colors',
          // A button is as wide as its text, not as its parent, whatever the parent's `min-w-0`:
          // capped, a long name (up to 200 from a tender) is cut by `truncate` rather than push the page sideways.
          variant === 'bar' && 'max-w-full rounded-full bg-surface-muted py-1.5 ps-1.5 pe-3 hover:bg-border',
          variant === 'rail' &&
            !collapsed &&
            'w-full rounded-xl border border-border p-2 hover:border-primary hover:bg-primary-subtle',
          collapsed && 'justify-center rounded-full',
        )}
      >
        {name ? (
          <Avatar name={name} tone={id ? toneFor(id) : undefined} size="md" decorative />
        ) : (
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-raised">
            <WorksiteIcon className="size-4" aria-hidden />
          </span>
        )}
        {!collapsed && (
          <>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-2xs font-medium text-fg-muted">{t('label')}</span>
              <span className="truncate text-sm font-bold">{name ?? t('none')}</span>
            </span>
            <ChevronDownIcon className="size-4 shrink-0" aria-hidden />
          </>
        )}
      </button>

      <Dialog
        open={open}
        title={t('switch')}
        closeLabel={t('close')}
        placement={variant === 'bar' ? 'bottom' : 'start'}
        onClose={close}
      >
        <div className="flex flex-col gap-3">
          {worksites.length > 5 && (
            <label className="flex h-10 items-center gap-2 rounded-full bg-surface-muted px-3 text-fg-muted">
              <SearchIcon className="size-4 shrink-0" aria-hidden />
              <span className="sr-only">{t('search')}</span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('search')}
                className="min-w-0 flex-1 bg-transparent text-fg outline-none"
              />
            </label>
          )}
          <p className="text-sm font-semibold text-fg-muted">{t('mine', { count: worksites.length })}</p>
          {shown.length === 0 && <p className="text-sm text-fg-muted">{t('noMatch')}</p>}
          <ul className="-mx-2 flex flex-col">
            {shown.map((entry) => {
              const current = entry.id === id;
              return (
                <li key={entry.id}>
                  <button
                    type="button"
                    aria-current={current || undefined}
                    onClick={() => {
                      select(entry.id);
                      close();
                    }}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-xl p-2 text-start transition-colors',
                      current ? 'bg-primary-subtle' : 'hover:bg-surface-muted',
                    )}
                  >
                    <Avatar name={entry.name} tone={toneFor(entry.id)} size="md" decorative />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-semibold">{entry.name}</span>
                      <span className="truncate text-sm text-fg-muted">
                        {entry.client ?? entry.code}
                      </span>
                    </span>
                    <Badge tone={HEALTH_TONE[entry.health]} dot className="shrink-0">
                      {tHealth(entry.health)}
                    </Badge>
                    {current && (
                      <CheckIcon className="size-5 shrink-0 text-primary" aria-label={t('current')} />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-col border-t border-border pt-2">
            <Link
              href="/settings/worksites"
              onClick={close}
              className="flex h-11 items-center gap-3 rounded-control px-2 font-medium hover:bg-surface-muted"
            >
              <WorksiteIcon className="size-4 shrink-0 text-fg-muted" aria-hidden />
              {t('all')}
            </Link>
            <Link
              href="/settings"
              onClick={close}
              className="flex h-11 items-center gap-3 rounded-control px-2 font-medium hover:bg-surface-muted"
            >
              <SettingsIcon className="size-4 shrink-0 text-fg-muted" aria-hidden />
              {t('settings')}
            </Link>
          </div>
        </div>
      </Dialog>
    </>
  );
}
