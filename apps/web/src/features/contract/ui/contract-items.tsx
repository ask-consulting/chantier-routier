'use client';

import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { Permission, type IContractItem, type IUpdateContractItem } from '@chantia/shared';
import { Alert, Badge, Button, ConfirmDialog, Dialog, EmptyState, Field, Skeleton, Table, TD, TH, THead, TRow } from '@/shared/ui';
import { CreateIcon, DeleteIcon, EditIcon, ImportIcon } from '@/shared/lib/icons';
import { formatAmount } from '@/shared/lib/format';
import { fromStoredAmount, toStoredAmount } from '@/shared/lib/currency';
import { typed } from '@/shared/lib/typed';
import type { Locale } from '@/shared/i18n/config';
import { useAccessGrant, usePermission } from '@/features/auth';
import { useForgetWhenDenied } from '@/shared/lib/use-forget-when-denied';
import { contractKeys } from '../api/contract.api';
import { useContractItems, useContractSections, useDeleteContractItem, useSaveContractItem } from '../api/contract.queries';
import { bySection, formatQuantity, refusal } from '../model/contract-display';
import { ContractImportDialog } from './contract-import';

/**
 * The worksite's schedule of items — what the contract asks for, how much of
 * it the tasks share, how much is done. Prices show only when the API sent
 * them: it withholds them without `budget:read` on the worksite.
 */
export function ContractItems({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('contract');
  const tForm = useTranslations('form.errors');
  const tNav = useTranslations('worksiteNav');
  const locale = useLocale() as Locale;
  // The schedule and its chapters, under contract:read on this worksite only: without it,
  // never asked — and taken away while open, what was read leaves the cache at once.
  const readsContract = usePermission(Permission.CONTRACT_READ, worksiteId);
  const items = useContractItems(worksiteId, readsContract);
  const sections = useContractSections(worksiteId, readsContract);
  useForgetWhenDenied(contractKeys.items(worksiteId), readsContract);
  useForgetWhenDenied(contractKeys.sections(worksiteId), readsContract);
  const canManage = usePermission(Permission.CONTRACT_MANAGE, worksiteId);
  const [editing, setEditing] = useState<IContractItem | 'new' | null>(null);
  const [removing, setRemoving] = useState<IContractItem | null>(null);
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<number | null>(null);
  const remove = useDeleteContractItem(worksiteId);
  // budget:read taken away while open: the prices and amounts go from the screen at once, and the
  // schedule is read again, without them — never kept on screen nor in the cache under a right gone.
  // The account's own rights, read: until then the role's base profile answers, which may hold
  // budget:read where the administrator gave none — prices wait for the real answer, and so does
  // the reading again (a guess is no reason to ask). Kept while read anew: no flicker on a focus back.
  const grantRead = useAccessGrant() !== null;
  const budgetHeld = usePermission(Permission.BUDGET_READ, worksiteId);
  const seesBudget = grantRead && budgetHeld;
  const carriesPrices = items.data?.some((item) => item.unitPrice !== undefined) ?? false;
  useRereadWhenDenied(worksiteId, seesBudget || !grantRead, carriesPrices);
  const priced = seesBudget && carriesPrices;
  const why = refusal(remove.error, (key) => tForm.has(key));

  if (!readsContract) {
    return <EmptyState title={tNav('noAccess')} description={tNav('noAccessDescription')} />;
  }

  const add = canManage && (
    <div className="flex flex-wrap justify-end gap-2">
      <Button
        variant="secondary"
        onClick={() => {
          setImported(null);
          setImporting(true);
        }}
      >
        <ImportIcon className="size-4 shrink-0" aria-hidden />
        {t('import')}
      </Button>
      <Button variant="primary" onClick={() => setEditing('new')}>
        <CreateIcon className="size-4 shrink-0" aria-hidden />
        {t('addItem')}
      </Button>
    </div>
  );

  return (
    <div className="flex flex-col gap-section">
      <div className="flex justify-end">{add}</div>
      {imported !== null && <Alert tone="success">{t('imported', { count: imported })}</Alert>}
      {importing && (
        <ContractImportDialog
          worksiteId={worksiteId}
          onClose={() => setImporting(false)}
          onImported={(created) => {
            setImporting(false);
            setImported(created);
          }}
        />
      )}
      {editing && (
        <ItemDialog worksiteId={worksiteId} item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
      <ConfirmDialog
        open={removing !== null}
        title={t('removeTitle', { number: removing?.number ?? '' })}
        description={t('removeDescription')}
        confirmLabel={t('remove')}
        cancelLabel={t('cancel')}
        tone="danger"
        pending={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing.id, { onSettled: () => setRemoving(null) })}
        onCancel={() => setRemoving(null)}
      />
      {remove.isError && <Alert tone="danger">{why ? tForm(why) : t('saveError')}</Alert>}

      {items.isPending && <Skeleton className="h-24" />}
      {items.isError && <Alert tone="danger">{t('loadError')}</Alert>}
      {items.data?.length === 0 && <EmptyState title={t('emptyTitle')} description={t('emptyDescription')} action={add} />}
      {items.data && items.data.length > 0 && (
        <Table>
          <THead>
            <tr>
              <TH>{t('number')}</TH>
              <TH>{t('label')}</TH>
              <TH>{t('unit')}</TH>
              <TH numeric>{t('contractQuantity')}</TH>
              <TH numeric>{t('allocated')}</TH>
              <TH numeric>{t('done')}</TH>
              {priced && <TH numeric>{t('unitPrice')}</TH>}
              {priced && <TH numeric>{t('contractValue')}</TH>}
              {canManage && <TH />}
            </tr>
          </THead>
          <tbody>
            {bySection(items.data, readsContract ? (sections.data ?? []) : []).map((group) => [
              // A chapter's heading: its number left to right, its title isolated — an Arabic title keeps its place.
              (sections.data?.length ?? 0) > 0 && (
                <tr key={`section:${group.section?.id ?? 'none'}`} className="border-t border-border bg-surface-muted">
                  <TH scope="colgroup" colSpan={6 + (priced ? 2 : 0) + (canManage ? 1 : 0)} className="text-start text-sm">
                    {group.section === null ? (
                      t('noSection')
                    ) : (
                      <>
                        {/* A real space, not a margin: a margin inside the ltr number falls on
                            the wrong side in Arabic, and the number sticks to the title. */}
                        {group.section.number !== null && (
                          <>
                            <span className="tabular-nums" dir="ltr">
                              {group.section.number}
                            </span>{' '}
                          </>
                        )}
                        {`\u2068${group.section.label}\u2069`}
                      </>
                    )}
                  </TH>
                </tr>
              ),
              ...group.items.map((item) => (
              <TRow key={item.id}>
                <TD className="font-medium tabular-nums" dir="ltr">
                  {item.number}
                </TD>
                <TD className="min-w-48">{item.label}</TD>
                <TD>{item.unit}</TD>
                <TD numeric className="whitespace-nowrap">{formatQuantity(item.contractQuantity, locale)}</TD>
                <TD numeric>
                  <div className="flex flex-col items-end gap-1">
                    <span className="whitespace-nowrap">{formatQuantity(item.allocated, locale)}</span>
                    {item.overAllocated && <Badge tone="signal">{t('overAllocated')}</Badge>}
                  </div>
                </TD>
                <TD numeric className="whitespace-nowrap">{formatQuantity(item.done, locale)}</TD>
                {priced && <TD numeric className="whitespace-nowrap">{formatAmount(item.unitPrice, locale)}</TD>}
                {priced && <TD numeric className="whitespace-nowrap">{formatAmount(item.contractValue, locale)}</TD>}
                {canManage && (
                  <TD className="whitespace-nowrap text-end">
                    <Button variant="ghost" size="sm" aria-label={t('editItem', { number: item.number })} title={t('edit')} onClick={() => setEditing(item)}>
                      <EditIcon className="size-4" aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-danger"
                      aria-label={t('removeItem', { number: item.number })}
                      title={t('remove')}
                      onClick={() => setRemoving(item)}
                    >
                      <DeleteIcon className="size-4" aria-hidden />
                    </Button>
                  </TD>
                )}
              </TRow>
              )),
            ])}
          </tbody>
        </Table>
      )}
    </div>
  );
}

/**
 * Prices in hand without budget:read — the right fallen while open, or a copy
 * cached while it was held: the schedule read again, as the API now sends it.
 * Once, not in a loop: an answer that still carried them changes nothing here.
 */
function useRereadWhenDenied(worksiteId: string, seesBudget: boolean, carriesPrices: boolean): void {
  const queries = useQueryClient();
  useEffect(() => {
    if (!seesBudget && carriesPrices) {
      void queries.invalidateQueries({ queryKey: contractKeys.items(worksiteId) });
    }
  }, [queries, worksiteId, seesBudget, carriesPrices]);
}

/**
 * A new item, or a change to one. Only what changed is sent: once quantities
 * are recorded, the price and the contract quantity are frozen, and resending
 * them unchanged would be refused. The price is asked only of whoever sees it.
 */
function ItemDialog({ worksiteId, item, onClose }: { worksiteId: string; item: IContractItem | null; onClose: () => void }) {
  const t = useTranslations('contract');
  const tForm = useTranslations('form.errors');
  const save = useSaveContractItem(worksiteId);
  // As the table: the role's guess before the account's rights are read is never enough to ask for, nor send, a price.
  const grantRead = useAccessGrant() !== null;
  const budgetHeld = usePermission(Permission.BUDGET_READ, worksiteId);
  const seesPrices = grantRead && budgetHeld;
  const [number, setNumber] = useState(item?.number ?? '');
  const [label, setLabel] = useState(item?.label ?? '');
  const [unit, setUnit] = useState(item?.unit ?? '');
  const [quantity, setQuantity] = useState(item ? String(item.contractQuantity) : '');
  const [price, setPrice] = useState(item?.unitPrice !== undefined ? String(fromStoredAmount(item.unitPrice)) : '');
  const contractQuantity = typed(quantity, 0);
  const unitPrice = price.trim() === '' ? null : typed(price, 0);
  const complete = number.trim() && label.trim() && unit.trim() && contractQuantity !== null && (price.trim() === '' || unitPrice !== null);
  const why = refusal(save.error, (key) => tForm.has(key));

  const submit = () => {
    if (!complete || contractQuantity === null) {
      return;
    }
    const stored = unitPrice === null ? undefined : toStoredAmount(unitPrice);
    const all = { number: number.trim(), label: label.trim(), unit: unit.trim(), contractQuantity };
    const data: IUpdateContractItem = item
      ? Object.fromEntries(
          Object.entries({ ...all, ...(seesPrices && stored !== undefined ? { unitPrice: stored } : {}) }).filter(
            ([key, value]) => item[key as keyof IContractItem] !== value,
          ),
        )
      : { ...all, ...(seesPrices && stored !== undefined ? { unitPrice: stored } : {}) };
    if (item && Object.keys(data).length === 0) {
      onClose();
      return;
    }
    save.mutate({ id: item?.id ?? null, data }, { onSuccess: onClose });
  };

  return (
    <Dialog
      open
      size="md"
      title={item ? t('editTitle', { number: item.number }) : t('addItem')}
      closeLabel={t('cancel')}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!complete} onClick={submit}>
            {t('save')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {save.isError && <Alert tone="danger">{why ? tForm(why) : t('saveError')}</Alert>}
        <div className="grid grid-cols-3 gap-3">
          <Field label={t('number')} required dir="ltr" maxLength={30} value={number} onChange={(event) => setNumber(event.target.value)} />
          <Field label={t('unit')} required maxLength={12} value={unit} onChange={(event) => setUnit(event.target.value)} />
          <Field
            label={t('contractQuantity')}
            required
            inputMode="decimal"
            value={quantity}
            error={quantity.trim() && contractQuantity === null ? t('invalidQuantity') : undefined}
            onChange={(event) => setQuantity(event.target.value)}
          />
        </div>
        <Field label={t('label')} required maxLength={500} value={label} onChange={(event) => setLabel(event.target.value)} />
        {seesPrices && (
          <Field
            label={t('unitPrice')}
            hint={t('unitPriceHint')}
            inputMode="decimal"
            value={price}
            error={price.trim() && unitPrice === null ? t('invalidPrice') : undefined}
            onChange={(event) => setPrice(event.target.value)}
          />
        )}
      </div>
    </Dialog>
  );
}
