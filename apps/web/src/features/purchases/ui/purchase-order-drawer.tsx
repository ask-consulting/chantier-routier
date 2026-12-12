'use client';

import { useState, type ComponentType } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { MAX_QUANTITY, purchaseLineTotal, purchaseOrderTotal, type ICreatePurchaseOrder, type MaterialUnit } from '@chantia/shared';
import { pickerLabels, supplierDetail } from '@/shared/lib/naming';
import { Alert, Button, ConfirmDialog, Drawer, Field, Select } from '@/shared/ui';
import { ApiError } from '@/shared/api/http-client';
import { savedNothing } from '@/shared/lib/request-id';
import { CreateIcon, DeleteIcon } from '@/shared/lib/icons';
import { toStoredAmount } from '@/shared/lib/currency';
import { formatAmount } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { useIssuePurchaseOrder, useRefreshPurchases, useSupplierOptions } from '../api/purchase.queries';
import { today, typed } from '@/shared/lib/typed';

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


/**
 * A new order: a supplier, dates, and its lines. Each line's total is
 * previewed with the very function the API stores it with, so what is shown
 * here is what the order will say.
 *
 * A send left without an answer may have issued it: from then on what was sent
 * is held as it is, key included — sent again, the API issues it once. The
 * only other way out is to give it up, after a question that says so.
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
  const tForm = useTranslations('form.errors');
  const locale = useLocale() as Locale;
  const suppliers = useSupplierOptions();
  const supplierNames = pickerLabels(suppliers.data ?? [], (supplier) => supplier.name, supplierDetail);
  const issue = useIssuePurchaseOrder(worksiteId);
  const refresh = useRefreshPurchases();
  // What was sent and may be issued: the very same body goes again, whatever the later refusals say.
  const [held, setHeld] = useState<ICreatePurchaseOrder | null>(null);
  const [leaving, setLeaving] = useState(false);
  // Closed from the press: what is shown while it goes is what went.
  const fixed = held !== null || issue.isPending;
  const [supplierId, setSupplierId] = useState('');
  const [orderedOn, setOrderedOn] = useState(today);
  const [expectedOn, setExpectedOn] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>(() => [emptyLine()]);

  const parsed = lines.map((line) => {
    const quantity = typed(line.quantity, 0.001, MAX_QUANTITY);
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
  // Past what is counted exactly, the API has no such amount: not sent.
  const tooMuch = total !== null && !Number.isSafeInteger(total);

  const change = (key: number, patch: Partial<Line>) =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  // Why the API refused, in the words of this form: its key, one of its lines, its supplier.
  const refused = issue.error instanceof ApiError ? issue.error.fields?.[0] : undefined;
  const line = /^lines\.(\d+)/.exec(refused?.field ?? '')?.[1];
  const turnedDown = issue.isError && savedNothing(issue.error);
  const why =
    refused?.code === 'purchases.errors.clientIdTaken'
      ? t('errors.orderClientIdTaken')
      : // Held, the refusal tells nothing of the first send: its reason would send back to lines closed for good.
      held
        ? t('refusedAfterSilence')
        : line !== undefined
        ? t('errors.orderedLine', { n: Number(line) + 1 })
        : refused?.field === 'supplierId'
          ? tForm('unknownSupplier')
          : t('issueFailed');

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!held && (!valid || tooMuch)) {
      return;
    }
    const data: ICreatePurchaseOrder = held ?? {
      clientId: crypto.randomUUID(),
      supplierId,
      orderedOn,
      expectedOn: expectedOn || null,
      notes: notes.trim() || null,
      lines: parsed.map((entry) => ({
        materialId: entry.line.materialId,
        quantity: entry.quantity as number,
        unitPrice: entry.unitPrice as number,
      })),
    };
    issue.mutate(data, {
      onSuccess: onClose,
      onError: (error) => {
        if (!savedNothing(error)) {
          setHeld(data);
        }
      },
    });
  };
  const leave = () => {
    // Waiting for the network, nothing has left: that send is taken back. Gone meanwhile, it is waited for.
    if (issue.isPaused && !issue.takeBack()) {
      return;
    }
    if (held) {
      setLeaving(true);
    } else {
      onClose();
    }
  };
  const giveUp = () => {
    // It may be there: the list says so before anyone types it again.
    refresh();
    onClose();
  };

  return (
    <>
      <Drawer
        open
        title={t('createTitle')}
        closeLabel={t('close')}
        onClose={leave}
        busy={issue.isPending && !issue.isPaused}
        // What the send came to is said by its button: at the top, it was out of sight of who pressed.
        footer={
          <div className="flex flex-col gap-3">
            {held && !turnedDown && <Alert tone="signal">{t('mayBeIssued')}</Alert>}
            {turnedDown && <Alert tone="danger">{why}</Alert>}
            {tooMuch && <Alert tone="danger">{t('totalTooBig')}</Alert>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
              {total !== null && (
                <span className="text-sm text-fg-muted sm:me-auto">
                  {t('total')} <span className="font-semibold tabular-nums text-fg">{formatAmount(total, locale)}</span>
                </span>
              )}
              <Button variant="secondary" onClick={leave} disabled={issue.isPending && !issue.isPaused}>
                {t(held ? 'giveUp' : 'cancel')}
              </Button>
              <Button variant="primary" type="submit" form="purchase-order-form" loading={issue.isPending} disabled={!held && (!valid || tooMuch)}>
                {t(held ? 'sendAgain' : 'issue')}
              </Button>
            </div>
          </div>
        }
      >
        <form id="purchase-order-form" onSubmit={submit} className="flex flex-col gap-section">
          <fieldset disabled={fixed} className="flex min-w-0 flex-col gap-section">
            <fieldset className="flex min-w-0 flex-col gap-stack">
              <Select
                label={t('supplier')}
                required
                options={[
                  { value: '', label: t('pickSupplier') },
                  ...(suppliers.data ?? []).map((supplier, index) => ({ value: supplier.id, label: supplierNames[index]! })),
                ]}
                value={supplierId}
                onChange={(event) => setSupplierId(event.target.value)}
                hint={suppliers.data?.length === 0 ? t('noSupplier') : undefined}
              />
              <div className="grid grid-cols-1 gap-stack sm:grid-cols-2">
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

            <fieldset className="flex min-w-0 flex-col gap-stack">
              <legend className="mb-2 text-sm font-semibold">{t('lines')}</legend>
              {parsed.map(({ line, quantity, unitPrice, lineTotal }, index) => (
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
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Field
                      label={line.unit ? t('quantityIn', { unit: line.unit }) : t('quantity')}
                      inputMode="decimal"
                      value={line.quantity}
                      onChange={(event) => change(line.key, { quantity: event.target.value })}
                      error={line.quantity.trim() !== '' && quantity === null ? t('errors.quantityInvalid') : undefined}
                    />
                    <Field
                      label={t('unitPrice')}
                      inputMode="decimal"
                      value={line.price}
                      onChange={(event) => change(line.key, { price: event.target.value })}
                      error={line.price.trim() !== '' && unitPrice === null ? t('errors.priceInvalid') : undefined}
                    />
                    <p className="self-end pb-2 text-sm tabular-nums text-fg-muted">
                      {lineTotal === null ? '—' : formatAmount(lineTotal, locale)}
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
          </fieldset>
        </form>
      </Drawer>
      <ConfirmDialog
        open={leaving}
        tone="danger"
        title={t('giveUpOrderTitle')}
        description={t('giveUpOrderDescription')}
        confirmLabel={t('giveUpConfirm')}
        cancelLabel={t('giveUpOrderBack')}
        onConfirm={giveUp}
        onCancel={() => setLeaving(false)}
      />
    </>
  );
}
