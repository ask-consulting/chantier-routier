'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Permission, type IWorksite } from '@chantia/shared';
import { Alert, Button, ButtonLink, EmptyState, Field, Select, SeeMore, Skeleton } from '@/shared/ui';
import { CreateIcon } from '@/shared/lib/icons';
import { usePermissionEverywhere } from '@/features/auth';
import { useWorksites } from '../api/worksite.queries';
import { WORKSITE_STATUS } from '../model/worksite-display';
import { useWorksiteFilters, type StatusFilter } from '../model/use-worksite-filters';
import { WorksiteDrawer, type ClientPicker } from './worksite-drawer';
import { WorksiteList } from './worksite-table';

/**
 * The worksite list screen — same shape as `WorkerListPage`: the four states a
 * remote list can be in, plus "empty *because of a filter*", which needs a
 * different sentence and a different way out than "nothing was ever created".
 *
 * The route file in `app/` only mounts it — and hands in the client picker,
 * which belongs to another feature.
 */
export function WorksiteListPage({
  ClientPicker,
  fromTender = false,
}: {
  ClientPicker?: ClientPicker;
  /** « Depuis un DAO » offered: the route says when the tender's reading is served (docs/29). */
  fromTender?: boolean;
} = {}) {
  const t = useTranslations('worksites');
  const tStatus = useTranslations('worksiteStatus');
  const filters = useWorksiteFilters();
  const canCreate = usePermissionEverywhere(Permission.WORKSITE_MANAGE);
  // A tender read into a draft makes a worksite and its schedule (docs/29): both rights, on every worksite.
  const canReadTender = usePermissionEverywhere(Permission.CONTRACT_MANAGE) && canCreate && fromTender;
  // One slot for the target, not two booleans, so the drawer can never be
  // asked to both create and edit at once.
  const [editing, setEditing] = useState<IWorksite | null>(null);
  // `#new`: the home page's « Créer un chantier » lands on the form, not on the list.
  const [creating, setCreating] = useState(
    () => typeof window !== 'undefined' && window.location.hash === '#new',
  );
  const list = useWorksites(filters.params);
  const { items, isPending, isError, error, isPlaceholderData } = list;

  const statusOptions = [
    { value: 'all', label: t('allStatuses') },
    ...WORKSITE_STATUS.map((status) => ({ value: status, label: tStatus(status) })),
  ];

  // Creating is for whoever may: a `#new` typed by another opens nothing.
  const drawerOpen = (creating && canCreate) || editing !== null;
  const closeDrawer = (): void => {
    setCreating(false);
    setEditing(null);
    // Closed once: a reload, or back, does not open it again.
    if (window.location.hash === '#new') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  };

  return (
    <section className="flex flex-col gap-section">
      <header className="flex flex-wrap items-baseline justify-between gap-stack">
        <div className="flex items-baseline gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
          {items && <span className="text-sm text-fg-muted">{list.total}</span>}
        </div>
        {/* Shown to whoever manages every worksite: a new worksite is the
          * company's, and the API asks the same. This only spares a pointless 403. */}
        <div className="flex flex-wrap gap-2">
          {canReadTender && <ButtonLink href="/dao-imports">{t('fromTender')}</ButtonLink>}
          {canCreate && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <CreateIcon className="size-4 shrink-0" aria-hidden />
              {t('create')}
            </Button>
          )}
        </div>
      </header>

      {/* Remounted per target (`worksite-1`, or `create`) so the form always
        * starts from the right values. */}
      <WorksiteDrawer
        key={editing?.id ?? 'create'}
        open={drawerOpen}
        worksite={editing}
        onClose={closeDrawer}
        ClientPicker={ClientPicker}
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="sm:flex-1">
          <Field
            label={t('searchLabel')}
            type="search"
            value={filters.search}
            onChange={(event) => filters.setSearch(event.target.value)}
            placeholder={t('searchPlaceholder')}
          />
        </div>
        <Select
          label={t('statusLabel')}
          options={statusOptions}
          value={filters.status}
          onChange={(event) => filters.setStatus(event.target.value as StatusFilter)}
        />
        {filters.isFiltering && (
          <Button variant="ghost" onClick={filters.clear}>
            {t('clearFilters')}
          </Button>
        )}
      </div>

      {isPending && (
        <div className="flex flex-col gap-2" aria-busy>
          {/* Same height as the rows they replace, so the table does not jump. */}
          <Skeleton className="h-10" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      )}

      {isError && (
        <Alert tone="danger">
          {t('loadError', {
            reason: error instanceof Error ? error.message : t('unknownError'),
          })}
        </Alert>
      )}

      {items && items.length === 0 && !filters.isFiltering && (
        <EmptyState
          title={t('emptyTitle')}
          description={t('emptyDescription')}
          action={
            canCreate && (
              <Button variant="primary" onClick={() => setCreating(true)}>
                {t('create')}
              </Button>
            )
          }
        />
      )}

      {items && items.length === 0 && filters.isFiltering && (
        <EmptyState
          title={t('noResultTitle')}
          description={t('noResultDescription')}
          action={<Button onClick={filters.clear}>{t('clearFilters')}</Button>}
        />
      )}

      {items && items.length > 0 && (
        // Dimmed while a new filter is in flight: the rows on screen are the
        // previous answer.
        <div className={isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
          <WorksiteList worksites={items} onEdit={setEditing} />
        </div>
      )}
      <SeeMore list={list} />
    </section>
  );
}
