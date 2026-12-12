'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { MAX_QUANTITY, translated, type ICreateDelivery, type IPurchaseOrder } from '@chantia/shared';
import { Alert, Button, ConfirmDialog, Dialog, Field } from '@/shared/ui';
import { ApiError } from '@/shared/api/http-client';
import type { Locale } from '@/shared/i18n/config';
import { savedNothing } from '@/shared/lib/request-id';
import { useRecordDelivery, useRefreshPurchases } from '../api/purchase.queries';
import { today, typed } from '@/shared/lib/typed';

/**
 * Counting what came off the truck, against the order. Each line starts
 * empty — a truck rarely brings the whole rest, and a field already filled is
 * a field nobody checks — with one button for when it did. A line left empty
 * did not arrive. No price here: the one who receives is often the one who
 * does not see them.
 *
 * A send left without an answer may have been recorded: from then on what was
 * sent is held as it is, key included — sent again, the API counts it once.
 * The only other way out is to give it up, after a question that says so.
 */
export function ReceiveDeliveryDialog({
  order,
  onClose,
}: {
  order: IPurchaseOrder;
  onClose: () => void;
}) {
  const t = useTranslations('purchases');
  const locale = useLocale() as Locale;
  const record = useRecordDelivery();
  const refresh = useRefreshPurchases();
  // What was sent and may be recorded: the very same body goes again, whatever the later refusals say.
  const [held, setHeld] = useState<ICreateDelivery | null>(null);
  const [leaving, setLeaving] = useState(false);
  // Closed from the press: what is shown while it goes is what went.
  const fixed = held !== null || record.isPending;
  const [deliveredOn, setDeliveredOn] = useState(today);
  const [noteNumber, setNoteNumber] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const allTheRest = () =>
    setQuantities(
      Object.fromEntries(order.lines.map((line) => [line.id, line.receipt.remaining > 0 ? String(line.receipt.remaining) : ''])),
    );

  const lines = order.lines.map((line) => {
    const text = quantities[line.id] ?? '';
    return { line, filled: text.trim() !== '', text, quantity: typed(text, 0.001, MAX_QUANTITY) };
  });
  const received = lines.filter(({ filled }) => filled).map(({ line, quantity }) => ({ orderLineId: line.id, quantity }));
  const valid = received.length > 0 && received.every((entry) => entry.quantity !== null);

  const nameOf = (line: IPurchaseOrder['lines'][number]) => line.label ?? translated(line.labels, locale, line.materialId);
  // A refusal counts the lines as sent: those left empty are not among them.
  const nameOfSent = (index: number) => {
    const line = order.lines.find((each) => each.id === (held?.lines ?? received)[index]?.orderLineId);
    return line ? nameOf(line) : String(index + 1);
  };

  // The API says why it refused: the order closed meanwhile, a date ahead, a line.
  const refused = record.error instanceof ApiError ? record.error.fields?.[0] : undefined;
  const known = refused?.code.startsWith('purchases.errors.') ? `errors.${refused.code.slice('purchases.errors.'.length)}` : null;
  const turnedDown = record.isError && savedNothing(record.error);
  // Held, the refusal tells nothing of the first send — an order closed since may be closed by it.
  const why = held && refused?.code !== 'purchases.errors.clientIdTaken'
    ? t('receiptRefusedAfterSilence')
    : known && t.has(known)
    ? t(known)
    : refused?.field === 'deliveredOn'
      ? t('errors.deliveredOn')
      : refused?.field.startsWith('lines.')
        ? t('errors.receivedLine', { line: nameOfSent(Number(refused.field.split('.')[1])) })
        : t('receiveFailed');

  const submit = () => {
    const data: ICreateDelivery = held ?? {
      clientId: crypto.randomUUID(),
      deliveredOn,
      noteNumber: noteNumber.trim() || null,
      lines: received.map((entry) => ({ orderLineId: entry.orderLineId, quantity: entry.quantity ?? 0 })),
    };
    record.mutate(
      { orderId: order.id, data },
      {
        onSuccess: onClose,
        onError: (error) => {
          if (!savedNothing(error)) {
            setHeld(data);
          }
        },
      },
    );
  };
  const leave = () => {
    // Waiting for the network, nothing has left: that send is taken back. Gone meanwhile, it is waited for.
    if (record.isPaused && !record.takeBack()) {
      return;
    }
    if (held) {
      setLeaving(true);
    } else {
      onClose();
    }
  };
  const giveUp = () => {
    // It may be there: the order says what it has received before anyone types it again.
    refresh();
    onClose();
  };

  return (
    <>
      <Dialog
        open
        title={t('receiveTitle', { reference: order.reference })}
        closeLabel={t('close')}
        onClose={leave}
        busy={record.isPending && !record.isPaused}
        // What the send came to is said by its button: at the top, it was out of sight of who pressed.
        footer={
          <div className="flex flex-col gap-3">
            {held && !turnedDown && <Alert tone="signal">{t('mayBeReceived')}</Alert>}
            {turnedDown && <Alert tone="danger">{why}</Alert>}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={leave} disabled={record.isPending && !record.isPaused}>
                {t(held ? 'giveUp' : 'cancel')}
              </Button>
              <Button variant="primary" loading={record.isPending} disabled={!held && !valid} onClick={submit}>
                {t(held ? 'sendAgain' : 'receive')}
              </Button>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-fg-muted">{t('receiveDescription')}</p>
            <Button variant="secondary" size="sm" disabled={fixed} onClick={allTheRest}>
              {t('allTheRest')}
            </Button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('deliveredOn')} type="date" required disabled={fixed} value={deliveredOn} onChange={(event) => setDeliveredOn(event.target.value)} />
            <Field label={t('noteNumber')} maxLength={60} disabled={fixed} value={noteNumber} onChange={(event) => setNoteNumber(event.target.value)} />
          </div>
          {lines.map(({ line, filled, text, quantity }) => (
            <Field
              key={line.id}
              label={`${nameOf(line)} (${line.unit})`}
              hint={t('orderedDelivered', { ordered: line.receipt.ordered, delivered: line.receipt.delivered })}
              inputMode="decimal"
              disabled={fixed}
              error={filled && quantity === null ? t('errors.quantityInvalid') : undefined}
              value={text}
              onChange={(event) => setQuantities((current) => ({ ...current, [line.id]: event.target.value }))}
            />
          ))}
        </div>
      </Dialog>
      <ConfirmDialog
        open={leaving}
        tone="danger"
        title={t('giveUpTitle')}
        description={t('giveUpDescription')}
        confirmLabel={t('giveUpConfirm')}
        cancelLabel={t('giveUpBack')}
        onConfirm={giveUp}
        onCancel={() => setLeaving(false)}
      />
    </>
  );
}
