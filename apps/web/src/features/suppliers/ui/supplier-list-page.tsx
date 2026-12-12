'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Permission, type ISupplier } from '@chantia/shared';
import { Alert, Button, Card, CardBody, ConfirmDialog, EmptyState, Field, SeeMore, Skeleton } from '@/shared/ui';
import { CreateIcon, DeleteIcon, EditIcon, LandlinePhoneIcon } from '@/shared/lib/icons';
import { Can, usePermission } from '@/features/auth';
import { useDeleteSupplier, useSuppliers } from '../api/supplier.queries';
import { SupplierDrawer } from './supplier-drawer';

/** How long the list waits after the last keystroke before asking the server. */
const SEARCH_DEBOUNCE_MS = 300;

/**
 * The suppliers screen — the four states of a remote list, plus "empty
 * because of the search". One card per supplier, on every screen size: there
 * are few columns, and the phone is what a site manager comes here for.
 */
export function SupplierListPage() {
  const t = useTranslations('suppliers');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [editing, setEditing] = useState<ISupplier | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<ISupplier | null>(null);
  const canManage = usePermission(Permission.SUPPLIER_MANAGE);
  const remove = useDeleteSupplier();

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const list = useSuppliers(debounced ? { search: debounced } : undefined);
  const { items, isPending, isError, isPlaceholderData } = list;
  const filtering = search.trim().length > 0;

  const create = (
    <Can permission={Permission.SUPPLIER_MANAGE}>
      <Button variant="primary" onClick={() => setCreating(true)}>
        <CreateIcon className="size-4 shrink-0" aria-hidden />
        {t('create')}
      </Button>
    </Can>
  );

  return (
    <section className="flex flex-col gap-section">
      <header className="flex flex-wrap items-baseline justify-between gap-stack">
        <div className="flex items-baseline gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
          {items && <span className="text-sm text-fg-muted">{list.total}</span>}
        </div>
        {create}
      </header>

      <SupplierDrawer
        key={editing?.id ?? 'create'}
        open={creating || editing !== null}
        supplier={editing}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        onOpen={(supplier) => {
          setCreating(false);
          setEditing(supplier);
        }}
      />

      <Field
        label={t('searchLabel')}
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('searchPlaceholder')}
      />

      {isPending && (
        <div className="flex flex-col gap-2" aria-busy>
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      )}

      {isError && <Alert tone="danger">{t('loadError')}</Alert>}
      {remove.isError && <Alert tone="danger">{t('deleteFailed')}</Alert>}

      {items && items.length === 0 && (
        <EmptyState
          title={filtering ? t('noResultTitle') : t('emptyTitle')}
          description={filtering ? t('noResultDescription') : t('emptyDescription')}
          action={filtering ? <Button onClick={() => setSearch('')}>{t('clearSearch')}</Button> : create}
        />
      )}

      {items && items.length > 0 && (
        <ul className={isPlaceholderData ? 'flex flex-col gap-2 opacity-60 transition-opacity' : 'flex flex-col gap-2'}>
          {items.map((supplier) => (
            <li key={supplier.id}>
              <Card>
                <CardBody className="flex items-start justify-between gap-stack">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="font-medium">{supplier.name}</span>
                    <span className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg-muted">
                      {supplier.taxId && <span dir="ltr">{supplier.taxId}</span>}
                      {supplier.phone && (
                        <a
                          href={`tel:${supplier.phone.replace(/[^0-9+]/g, '')}`}
                          className="inline-flex items-center gap-1 hover:text-fg"
                          dir="ltr"
                        >
                          <LandlinePhoneIcon className="size-3.5 shrink-0" aria-hidden />
                          {supplier.phone}
                        </a>
                      )}
                      {supplier.address && <span>{supplier.address}</span>}
                    </span>
                  </div>
                  {canManage && (
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setEditing(supplier)}
                        aria-label={t('editFor', { name: supplier.name })}
                      >
                        <EditIcon className="size-4 shrink-0" aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-danger"
                        onClick={() => setDeleting(supplier)}
                        aria-label={t('deleteFor', { name: supplier.name })}
                      >
                        <DeleteIcon className="size-4 shrink-0" aria-hidden />
                      </Button>
                    </div>
                  )}
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <SeeMore list={list} />

      <ConfirmDialog
        open={deleting !== null}
        title={t('deleteTitle')}
        description={t('deleteDescription', { name: deleting?.name ?? '' })}
        confirmLabel={t('deleteConfirm')}
        cancelLabel={t('cancel')}
        tone="danger"
        pending={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSettled: () => setDeleting(null) })}
      />
    </section>
  );
}
