'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { IMyWorksite, WorksiteHealth } from '@chantia/shared';
import {
  Alert,
  Avatar,
  Badge,
  Card,
  CardBody,
  Cover,
  EmptyState,
  Field,
  Skeleton,
  toneFor,
} from '@/shared/ui';
import { TimesheetIcon, WorkerIcon, WorksiteIcon } from '@/shared/lib/icons';
import { formatDate } from '@/shared/lib/format';
import { cn } from '@/shared/lib/cn';
import type { Locale } from '@/shared/i18n/config';
import { useMyWorksites } from '../api/my-worksites.queries';
import { currentPhaseIndex, HEALTH_TONE } from '../model/my-worksites';

type Filter = 'all' | WorksiteHealth;
const FILTERS: Filter[] = ['all', 'late', 'control', 'ok'];

export function PhaseStrip({ worksite }: { worksite: IMyWorksite }) {
  const current = currentPhaseIndex(worksite);
  return (
    <div className="flex gap-[3px]" aria-hidden>
      {worksite.phases.map((phase, index) => (
        <span
          key={`${phase.label}-${index}`}
          className={cn(
            'h-1.5 flex-1 rounded-full',
            phase.progress >= 100
              ? 'bg-primary'
              : index === current
                ? worksite.health === 'late'
                  ? 'bg-danger'
                  : 'bg-primary'
                : 'bg-surface-muted',
          )}
        />
      ))}
    </div>
  );
}

/**
 * One worksite, as a card people already know how to read: a band across the
 * top (where its photo will go), its round face overlapping it, the name, then
 * how far it has come and what is next. The whole card is the link.
 */
function WorksiteCard({ worksite }: { worksite: IMyWorksite }) {
  const t = useTranslations('myWorksites');
  const locale = useLocale() as Locale;
  const current = currentPhaseIndex(worksite);
  const next = worksite.nextSteps[0];
  const tone = toneFor(worksite.id);
  return (
    <Link
      href={`/my-worksites/${worksite.id}`}
      aria-label={t('open', { name: worksite.name })}
      className="group block h-full rounded-2xl"
    >
      <Card className="flex h-full flex-col overflow-hidden rounded-2xl transition-shadow group-hover:shadow-overlay">
        <Cover tone={tone} className="h-24 shrink-0">
          <WorksiteIcon className="absolute end-4 top-3 size-14 opacity-20" aria-hidden />
          <Badge tone={HEALTH_TONE[worksite.health]} dot className="absolute start-3 top-3 shadow-raised">
            {t(`health.${worksite.health}`)}
          </Badge>
        </Cover>
        <CardBody className="flex flex-1 flex-col gap-3 pt-0">
          <div className="-mt-8 flex items-end justify-between gap-2">
            <Avatar
              name={worksite.name}
              tone={tone}
              size="lg"
              decorative
              // `relative`: the cover is positioned, and would otherwise paint over it.
              className="relative size-16 border-4 border-surface-raised text-lg"
            />
            <span className="text-2xl font-semibold tabular-nums">{worksite.progress} %</span>
          </div>
          <div className="min-w-0">
            <p className="truncate text-lg font-semibold group-hover:text-primary">{worksite.name}</p>
            <p className="truncate text-sm text-fg-muted">
              <span className="font-mono text-xs">{worksite.code}</span> ·{' '}
              <span>{worksite.client ?? t('noClient')}</span>
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <PhaseStrip worksite={worksite} />
            <span className="text-xs text-fg-muted">
              {worksite.phases.length === 0
                ? t('noPlan')
                : `${t('phaseOf', { index: current + 1, total: worksite.phases.length })} · ${worksite.phases[current]?.label}`}
            </span>
          </div>
          <div className="mt-auto flex items-center justify-between gap-3 border-t border-border pt-3 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <TimesheetIcon className="size-3.5 shrink-0 text-fg-muted" aria-hidden />
              {next ? (
                <span className="min-w-0 truncate">
                  <span className="font-medium">{formatDate(next.plannedStart, locale)}</span>
                  <span className="text-fg-muted"> · {next.label}</span>
                </span>
              ) : (
                <span className="text-fg-muted">{t('nothingNext')}</span>
              )}
            </span>
            <span className="flex shrink-0 items-center gap-1 text-fg-muted">
              <WorkerIcon className="size-3.5" aria-hidden />
              <span className="tabular-nums">{worksite.memberCount}</span>
              <span className="sr-only">{t('statTeamSub')}</span>
            </span>
          </div>
        </CardBody>
      </Card>
    </Link>
  );
}

/** The worksites in progress the signed-in person works on, the ones at risk first. */
export function MyWorksitesPage() {
  const t = useTranslations('myWorksites');
  const { data, isPending, isError } = useMyWorksites();
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');

  const mine = data ?? [];
  const count = (health: WorksiteHealth) => mine.filter((w) => w.health === health).length;
  const needle = search.trim().toLowerCase();
  const shown = mine.filter(
    (w) =>
      (filter === 'all' || w.health === filter) &&
      `${w.name} ${w.code} ${w.client ?? ''}`.toLowerCase().includes(needle),
  );

  return (
    <section className="flex flex-col gap-section">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
        {data && data.length > 0 && (
          <p className="text-sm text-fg-muted">
            {t('summary', { late: count('late'), control: count('control') })}
          </p>
        )}
      </header>

      {isPending && (
        <div className="grid gap-stack sm:grid-cols-2 xl:grid-cols-3" aria-busy>
          <Skeleton className="h-64 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      )}
      {isError && <Alert tone="danger">{t('loadError')}</Alert>}

      {data && mine.length === 0 && (
        <EmptyState title={t('noneTitle')} description={t('noneDescription')} />
      )}

      {mine.length > 0 && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-60 flex-1">
              <Field
                label={t('search')}
                type="search"
                placeholder={t('searchPlaceholder')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <div className="flex gap-2 overflow-x-auto pb-0.5">
              {FILTERS.map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  onClick={() => setFilter(key)}
                  className={cn(
                    'h-9 shrink-0 rounded-full px-4 text-sm font-semibold transition-colors',
                    filter === key
                      ? 'bg-primary text-fg-on-accent'
                      : 'bg-surface-muted text-fg-muted hover:text-fg',
                  )}
                >
                  {key === 'all' ? t('all') : t(`health.${key}`)} ·{' '}
                  {key === 'all' ? mine.length : count(key)}
                </button>
              ))}
            </div>
          </div>

          {shown.length === 0 ? (
            <EmptyState title={t('noMatch')} />
          ) : (
            // `grid-cols-1` is `minmax(0, 1fr)`: without it the single column grows to
            // fit a long name that will not wrap, and the cards run off the screen.
            <ul className="grid grid-cols-1 gap-stack sm:grid-cols-2 xl:grid-cols-3">
              {shown.map((worksite) => (
                <li key={worksite.id}>
                  <WorksiteCard worksite={worksite} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
