'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Permission, type IEquipment } from '@chantia/shared';
import { Alert, Button, EmptyState, Field, Select, SeeMore, Skeleton } from '@/shared/ui';
import { CreateIcon } from '@/shared/lib/icons';
import { useEquipmentCatalog, useEquipmentList } from '../api/equipment.queries';
import { EQUIPMENT_STATUSES, labelOf } from '../model/equipment-display';
import { usePermission } from '@/features/auth';
import {
  useEquipmentFilters,
  type CategoryFilter,
  type StatusFilter,
} from '../model/use-equipment-filters';
import { EquipmentDrawer } from './equipment-drawer';
import { EquipmentList } from './equipment-table';


/**
 * The fleet screen — the same shape as the other lists: the four states of a
 * remote list, plus "empty because of a filter".
 *
 * A machine is created in a drawer; it is edited and planned on its own page,
 * `/settings/equipment/[id]`.
 */
export function EquipmentListPage() {
  const t = useTranslations('equipment');
  const tStatus = useTranslations('equipmentStatus');
  const locale = useLocale();
  const filters = useEquipmentFilters();
  const catalog = useEquipmentCatalog();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const open = (machine: IEquipment) => router.push(`/settings/equipment/${machine.id}`);
  const mayWrite = usePermission(Permission.EQUIPMENT_MANAGE);
  const list = useEquipmentList(filters.params);
  const { items, isPending, isError, error, isPlaceholderData } = list;


  return (
    <section className="flex flex-col gap-section">
      <header className="flex flex-wrap items-baseline justify-between gap-stack">
        <div className="flex items-baseline gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
          {items && <span className="text-sm text-fg-muted">{list.total}</span>}
        </div>
        {mayWrite && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <CreateIcon className="size-4 shrink-0" aria-hidden />
            {t('create')}
          </Button>
        )}
      </header>

      <EquipmentDrawer key={creating ? 'create' : 'closed'} open={creating} onClose={() => setCreating(false)} onOpen={open} />

      {/* Two choices beside the search: they go to a second line rather than widen the page. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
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
          label={t('categoryFilterLabel')}
          options={[
            { value: 'all', label: t('allCategories') },
            ...(catalog.data ?? []).map((category) => ({
              value: category.id,
              label: labelOf(category, locale),
            })),
          ]}
          value={filters.category}
          onChange={(event) => filters.setCategory(event.target.value as CategoryFilter)}
        />
        <Select
          label={t('statusFilterLabel')}
          options={[
            { value: 'all', label: t('allStatuses') },
            ...EQUIPMENT_STATUSES.map((status) => ({ value: status, label: tStatus(status) })),
          ]}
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
            mayWrite && (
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
        <div className={isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
          <EquipmentList equipment={items} onEdit={open} onPlan={open} />
        </div>
      )}
      <SeeMore list={list} />
    </section>
  );
}
