'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Permission, PurchaseOrderStatus, translated, type IPurchaseOrder, type ReceiptStatus } from '@chantia/shared';
import { Alert, Badge, Button, Card, CardBody, Dialog, Field, type Tone } from '@/shared/ui';
import { formatAmount, formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { usePermission } from '@/features/auth';
import { ApiError } from '@/shared/api/http-client';
import { useEndPurchaseOrder } from '../api/purchase.queries';
import { ReceiveDeliveryDialog } from './receive-delivery-dialog';

/** `over` is the one to look at: more came than was ordered. */
const RECEIPT_TONE: Record<ReceiptStatus, Tone> = { pending: 'neutral', partial: 'info', complete: 'success', over: 'signal' };

/**
 * One order: its supplier, state, lines and what came of each — and, while it
 * is open, receiving against it or ending it. The same card in the worksite's
 * list, where the reference leads to the order's page, and on that page.
 *
 * The rights are read on the order's own worksite: a profile may order on one
 * site and only read on another.
 */
export function OrderCard({ order, linked = false, children }: { order: IPurchaseOrder; linked?: boolean; children?: ReactNode }) {
  const t = useTranslations('purchases');
  const locale = useLocale() as Locale;
  const canOrder = usePermission(Permission.PURCHASE_ORDER, order.worksiteId);
  const canReceive = usePermission(Permission.DELIVERY_RECORD, order.worksiteId);
  const [receiving, setReceiving] = useState(false);
  const [ending, setEnding] = useState(false);
  const open = order.status === PurchaseOrderStatus.ORDERED;
  const cancelled = order.status === PurchaseOrderStatus.CANCELLED;
  const reference = (
    <span className="font-semibold tabular-nums" dir="ltr">
      {order.reference}
    </span>
  );

  return (
    <Card>
      <CardBody className="flex flex-col gap-3">
        {receiving && <ReceiveDeliveryDialog order={order} onClose={() => setReceiving(false)} />}
        {ending && <EndDialog order={order} onClose={() => setEnding(false)} />}
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2">
            {linked ? (
              <Link href={`/purchases/${encodeURIComponent(order.id)}`} className="underline-offset-2 hover:underline" aria-label={t('openOrder', { reference: order.reference })}>
                {reference}
              </Link>
            ) : (
              reference
            )}
            <span>{order.supplierName}</span>
            <Badge tone={open ? 'info' : cancelled ? 'danger' : 'neutral'}>{t(`status.${order.status}`)}</Badge>
            {!cancelled && <Badge tone={RECEIPT_TONE[order.receiptStatus]}>{t(`receipt.${order.receiptStatus}`)}</Badge>}
          </div>
          {order.total !== undefined && <span className="font-semibold tabular-nums">{formatAmount(order.total, locale, 3)}</span>}
        </div>
        <p className="text-sm text-fg-muted">
          {t('orderedOnDate', { date: formatDate(order.orderedOn, locale) })}
          {order.expectedOn && ` · ${t('expectedOnDate', { date: formatDate(order.expectedOn, locale) })}`}
        </p>
        <ul className="flex flex-col gap-1 text-sm">
          {order.lines.map((line) => (
            <li key={line.id} className="flex justify-between gap-2">
              <span>
                {line.label ?? translated(line.labels, locale, line.materialId)}
                <span className="text-fg-muted">
                  {' · '}
                  <span className="tabular-nums">{line.quantity}</span> {line.unit}
                </span>
                {line.receipt.delivered > 0 && (
                  <span className={line.receipt.status === 'over' ? 'font-medium text-signal-on-subtle' : 'text-fg-muted'}>
                    {' · '}
                    {t('deliveredQuantity', { quantity: line.receipt.delivered, unit: line.unit })}
                  </span>
                )}
              </span>
              {line.lineTotal !== undefined && <span className="tabular-nums text-fg-muted">{formatAmount(line.lineTotal, locale, 3)}</span>}
            </li>
          ))}
        </ul>
        {children}
        {cancelled ? (
          <p className="text-sm text-danger">{t('cancelledBecause', { reason: order.cancelReason ?? '' })}</p>
        ) : !open ? (
          <p className="text-sm text-fg-muted">{t('closedBecause', { reason: order.closeReason ?? '' })}</p>
        ) : (
          (canReceive || canOrder) && (
            <div className="flex flex-wrap gap-2">
              {canReceive && (
                <Button variant="secondary" size="sm" onClick={() => setReceiving(true)}>
                  {t('receive')}
                </Button>
              )}
              {canOrder && (
                <Button variant="ghost" size="sm" className="text-danger" onClick={() => setEnding(true)}>
                  {order.receiptStatus === 'pending' ? t('cancelOrder') : t('closeOrder')}
                </Button>
              )}
            </div>
          )
        )}
      </CardBody>
    </Card>
  );
}

/**
 * Ending an order says why. Nothing came: it is cancelled, and keeps its
 * number. Something came: it is closed — what arrived stays, the rest is no
 * longer expected.
 */
function EndDialog({ order, onClose }: { order: IPurchaseOrder; onClose: () => void }) {
  const t = useTranslations('purchases');
  const end = useEndPurchaseOrder();
  const [reason, setReason] = useState('');
  const closing = order.receiptStatus !== 'pending';
  const action = closing ? t('closeOrder') : t('cancelOrder');
  // The API says why it refused: ended meanwhile, or a first delivery came.
  const code = end.error instanceof ApiError ? end.error.fields?.[0]?.code : undefined;
  const why = code?.startsWith('purchases.errors.') ? t(`errors.${code.slice('purchases.errors.'.length)}`) : t('endFailed');

  return (
    <Dialog
      open
      title={closing ? t('closeTitle', { reference: order.reference }) : t('cancelTitle', { reference: order.reference })}
      closeLabel={t('close')}
      onClose={onClose}
      busy={end.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={end.isPending}>
            {t('keepOrder')}
          </Button>
          <Button
            variant="danger"
            loading={end.isPending}
            disabled={!reason.trim()}
            onClick={() =>
              end.mutate(
                { id: order.id, ending: closing ? 'close' : 'cancel', data: { reason: reason.trim() } },
                { onSuccess: onClose },
              )
            }
          >
            {action}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">{closing ? t('closeDescription') : t('cancelDescription')}</p>
        {end.isError && <Alert tone="danger">{why}</Alert>}
        <Field label={t('cancelReason')} required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
      </div>
    </Dialog>
  );
}
