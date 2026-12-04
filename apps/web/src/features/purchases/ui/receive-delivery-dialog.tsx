'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { translated, type IPurchaseOrder } from '@chantia/shared';
import { Alert, Button, Dialog, Field } from '@/shared/ui';
import { ApiError } from '@/shared/api/http-client';
import type { Locale } from '@/shared/i18n/config';
import { useRecordDelivery } from '../api/purchase.queries';
import { today, typed } from '@/shared/lib/typed';

/**
 * Counting what came off the truck, against the order. Each line starts
 * empty — a truck rarely brings the whole rest, and a field already filled is
 * a field nobody checks — with one button for when it did. A line left empty
 * did not arrive. No price here: the one who receives is often the one who
 * does not see them.
 */
export function ReceiveDeliveryDialog({
  worksiteId,
  order,
  onClose,
}: {
  worksiteId: string;
  order: IPurchaseOrder;
  onClose: () => void;
}) {
  const t = useTranslations('purchases');
  const locale = useLocale() as Locale;
  const record = useRecordDelivery(worksiteId);
  const [deliveredOn, setDeliveredOn] = useState(today);
  const [noteNumber, setNoteNumber] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const allTheRest = () =>
    setQuantities(
      Object.fromEntries(order.lines.map((line) => [line.id, line.receipt.remaining > 0 ? String(line.receipt.remaining) : ''])),
    );

  const lines = order.lines.map((line) => ({ line, text: quantities[line.id] ?? '' }));
  const received = lines
    .filter(({ text }) => text.trim() !== '')
    .map(({ line, text }) => ({ orderLineId: line.id, quantity: typed(text, 0) }));
  const valid = received.length > 0 && received.every((entry) => entry.quantity !== null && entry.quantity > 0);

  // The API says why it refused: the order closed meanwhile, a date ahead, a line.
  const refused = record.error instanceof ApiError ? record.error.fields?.[0] : undefined;
  const why = refused?.code.startsWith('purchases.errors.')
    ? t(`errors.${refused.code.slice('purchases.errors.'.length)}`)
    : refused?.field === 'deliveredOn'
      ? t('errors.deliveredOn')
      : refused?.field.startsWith('lines.')
        ? t('errors.receivedLine')
        : t('receiveFailed');

  const submit = () =>
    record.mutate(
      {
        orderId: order.id,
        data: {
          deliveredOn,
          noteNumber: noteNumber.trim() || null,
          lines: received.map((entry) => ({ orderLineId: entry.orderLineId, quantity: entry.quantity ?? 0 })),
        },
      },
      { onSuccess: onClose },
    );

  return (
    <Dialog
      open
      title={t('receiveTitle', { reference: order.reference })}
      closeLabel={t('close')}
      onClose={onClose}
      busy={record.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={record.isPending}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={record.isPending} disabled={!valid} onClick={submit}>
            {t('receive')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-fg-muted">{t('receiveDescription')}</p>
          <Button variant="secondary" size="sm" onClick={allTheRest}>
            {t('allTheRest')}
          </Button>
        </div>
        {record.isError && <Alert tone="danger">{why}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('deliveredOn')} type="date" required value={deliveredOn} onChange={(event) => setDeliveredOn(event.target.value)} />
          <Field label={t('noteNumber')} maxLength={60} value={noteNumber} onChange={(event) => setNoteNumber(event.target.value)} />
        </div>
        {lines.map(({ line, text }) => (
          <Field
            key={line.id}
            label={`${line.label ?? translated(line.labels, locale, line.materialId)} (${line.unit})`}
            hint={t('orderedDelivered', { ordered: line.receipt.ordered, delivered: line.receipt.delivered })}
            inputMode="decimal"
            value={text}
            onChange={(event) => setQuantities((current) => ({ ...current, [line.id]: event.target.value }))}
          />
        ))}
      </div>
    </Dialog>
  );
}
