'use client';

import { useState, type ComponentType } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { purchaseLineTotal, purchaseOrderTotal, type MaterialUnit } from '@chantia/shared';
import { Alert, Button, Drawer, Field, Select } from '@/shared/ui';
import { CreateIcon, DeleteIcon } from '@/shared/lib/icons';
import { toStoredAmount } from '@/shared/lib/currency';
import { formatAmount } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { useIssuePurchaseOrder, useSupplierOptions } from '../api/purchase.queries';

export type MaterialPickerComponent = ComponentType<{
  value: string;
  onChange: (picked: { id: string; label: string; unit: MaterialUnit } | null) => void;
}>;

interface Line {
  key: number;
  materialId: string;
  unit: MaterialUnit | null;
  quantity: string;
  price: string;
}

let nextKey = 0;
const emptyLine = (): Line => ({ key: ++nextKey, materialId: '', unit: null, quantity: '', price: '' });

/** A number as typed — a comma or a point — or `null` when it is not one above `min`. */
function typed(value: string, min: number): number | null {
  const number = Number(value.trim().replace(',', '.'));
  return value.trim() !== '' && Number.isFinite(number) && number >= min ? number : null;
}

const today = (): string => new Date().toISOString().slice(0, 10);

/**
 * A new order: a supplier, dates, and its lines. Each line's total is
 * previewed with the very function the API stores it with, so what is shown
 * here is what the order will say.
 */
export function PurchaseOrderDrawer({
  worksiteId,
  onClose,
  MaterialPicker,
}: {
  worksiteId: string;
  /** Mounted only while open, so every opening starts from a blank order. */
  onClose: () => void;
  MaterialPicker: MaterialPickerComponent;
}) {
  const t = useTranslations('purchases');
  const locale = useLocale() as Locale;
  const suppliers = useSupplierOptions();
  const issue = useIssuePurchaseOrder(worksiteId);
  const [supplierId, setSupplierId] = useState('');
  const [orderedOn, setOrderedOn] = useState(today);
  const [expectedOn, setExpectedOn] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>(() => [emptyLine()]);

  const parsed = lines.map((line) => {
    const quantity = typed(line.quantity, 0.001);
    const price = typed(line.price, 0);
    const unitPrice = price === null ? null : toStoredAmount(price);
    return {
      line,
      quantity,
      unitPrice,
      lineTotal: quantity !== null && unitPrice !== null ? purchaseLineTotal(quantity, unitPrice) : null,
    };
  });
  const complete = parsed.every((entry) => entry.line.materialId && entry.quantity !== null && entry.unitPrice !== null);
  const valid = supplierId !== '' && orderedOn !== '' && complete && (expectedOn === '' || expectedOn >= orderedOn);
  const total = complete ? purchaseOrderTotal(parsed.map((entry) => ({ lineTotal: entry.lineTotal ?? 0 }))) : null;

  const change = (key: number, patch: Partial<Line>) =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));


  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!valid) {
      return;
    }
    issue.mutate(
      {
        supplierId,
        orderedOn,
        expectedOn: expectedOn || null,
        notes: notes.trim() || null,
        lines: parsed.map((entry) => ({
          materialId: entry.line.materialId,
          quantity: entry.quantity as number,
          unitPrice: entry.unitPrice as number,
        })),
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Drawer
      open
      title={t('createTitle')}
      closeLabel={t('close')}
      onClose={onClose}
      busy={issue.isPending}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
          {total !== null && (
            <span className="text-sm text-fg-muted sm:me-auto">
              {t('total')} <span className="font-semibold tabular-nums text-fg">{formatAmount(total, locale, 3)}</span>
            </span>
          )}
          <Button variant="secondary" onClick={onClose} disabled={issue.isPending}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" form="purchase-order-form" loading={issue.isPending} disabled={!valid}>
            {t('issue')}
          </Button>
        </div>
      }
    >
      <form id="purchase-order-form" onSubmit={submit} className="flex flex-col gap-section">
        {issue.isError && <Alert tone="danger">{t('issueFailed')}</Alert>}

        <fieldset className="flex flex-col gap-stack">
          <Select
            label={t('supplier')}
            required
            options={[
              { value: '', label: t('pickSupplier') },
              ...(suppliers.data ?? []).map((supplier) => ({ value: supplier.id, label: supplier.name })),
            ]}
            value={supplierId}
            onChange={(event) => setSupplierId(event.target.value)}
            hint={suppliers.data?.length === 0 ? t('noSupplier') : undefined}
          />
          <div className="grid gap-stack sm:grid-cols-2">
            <Field label={t('orderedOn')} type="date" required value={orderedOn} onChange={(event) => setOrderedOn(event.target.value)} />
            <Field
              label={t('expectedOn')}
              type="date"
              min={orderedOn}
              value={expectedOn}
              onChange={(event) => setExpectedOn(event.target.value)}
            />
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-stack">
          <legend className="mb-2 text-sm font-semibold">{t('lines')}</legend>
          {parsed.map(({ line, lineTotal }, index) => (
            <div key={line.key} className="flex flex-col gap-3 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">{t('lineN', { n: index + 1 })}</span>
                {lines.length > 1 && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-danger"
                    aria-label={t('removeLine', { n: index + 1 })}
                    onClick={() => setLines((current) => current.filter((candidate) => candidate.key !== line.key))}
                  >
                    <DeleteIcon className="size-4 shrink-0" aria-hidden />
                  </Button>
                )}
              </div>
              <MaterialPicker
                value={line.materialId}
                onChange={(picked) => change(line.key, { materialId: picked?.id ?? '', unit: picked?.unit ?? null })}
              />
              <div className="grid gap-3 sm:grid-cols-3">
                <Field
                  label={line.unit ? t('quantityIn', { unit: line.unit }) : t('quantity')}
                  inputMode="decimal"
                  value={line.quantity}
                  onChange={(event) => change(line.key, { quantity: event.target.value })}
                />
                <Field
                  label={t('unitPrice')}
                  inputMode="decimal"
                  value={line.price}
                  onChange={(event) => change(line.key, { price: event.target.value })}
                />
                <p className="self-end pb-2 text-sm tabular-nums text-fg-muted">
                  {lineTotal === null ? '—' : formatAmount(lineTotal, locale, 3)}
                </p>
              </div>
            </div>
          ))}
          <div>
            <Button variant="secondary" onClick={() => setLines((current) => [...current, emptyLine()])}>
              <CreateIcon className="size-4 shrink-0" aria-hidden />
              {t('addLine')}
            </Button>
          </div>
        </fieldset>

        <Field label={t('notes')} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} />
      </form>
    </Drawer>
  );
}
