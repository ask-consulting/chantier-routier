'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Permission, PurchaseOrderStatus, translated, type IPurchaseOrder } from '@chantia/shared';
import { Alert, Badge, Button, Card, CardBody, Dialog, EmptyState, Field, Skeleton } from '@/shared/ui';
import { CreateIcon } from '@/shared/lib/icons';
import { formatAmount, formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { usePermission } from '@/features/auth';
import { useCancelPurchaseOrder, usePurchaseOrders } from '../api/purchase.queries';
import { PurchaseOrderDrawer, type MaterialPickerComponent } from './purchase-order-drawer';

export type { MaterialPickerComponent };

/**
 * A worksite's purchase orders, newest first. Prices show only when the API
 * sent them — it withholds them from a caller without `budget:read` there, so
 * a foreman sees what is coming and how much, never what it cost.
 */
export function PurchaseOrders({
  worksiteId,
  MaterialPicker,
}: {
  worksiteId: string;
  MaterialPicker: MaterialPickerComponent;
}) {
  const t = useTranslations('purchases');
  const locale = useLocale() as Locale;
  const orders = usePurchaseOrders(worksiteId);
  const [creating, setCreating] = useState(false);
  const [cancelling, setCancelling] = useState<IPurchaseOrder | null>(null);
  // On this worksite, not anywhere: a profile may order on one site and only read on another.
  const canOrder = usePermission(Permission.PURCHASE_ORDER, worksiteId);

  const create = canOrder && (
    <Button variant="primary" onClick={() => setCreating(true)}>
      <CreateIcon className="size-4 shrink-0" aria-hidden />
      {t('create')}
    </Button>
  );

  return (
    <div className="flex flex-col gap-section">
      <div className="flex justify-end">{create}</div>

      {creating && (
        <PurchaseOrderDrawer worksiteId={worksiteId} onClose={() => setCreating(false)} MaterialPicker={MaterialPicker} />
      )}
      {cancelling && (
        <CancelDialog worksiteId={worksiteId} order={cancelling} onClose={() => setCancelling(null)} />
      )}

      {orders.isPending && <Skeleton className="h-24" />}
      {orders.isError && <Alert tone="danger">{t('loadError')}</Alert>}
      {orders.data?.length === 0 && (
        <EmptyState title={t('emptyTitle')} description={t('emptyDescription')} action={create} />
      )}

      <ul className="flex flex-col gap-2">
        {orders.data?.map((order) => {
          const cancelled = order.status === PurchaseOrderStatus.CANCELLED;
          return (
            <li key={order.id}>
              <Card>
                <CardBody className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="font-semibold tabular-nums" dir="ltr">
                        {order.reference}
                      </span>
                      <span>{order.supplierName}</span>
                      <Badge tone={cancelled ? 'danger' : 'info'}>{t(`status.${order.status}`)}</Badge>
                    </div>
                    {order.total !== undefined && (
                      <span className="font-semibold tabular-nums">{formatAmount(order.total, locale, 3)}</span>
                    )}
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
                        </span>
                        {line.lineTotal !== undefined && (
                          <span className="tabular-nums text-fg-muted">{formatAmount(line.lineTotal, locale, 3)}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                  {cancelled ? (
                    <p className="text-sm text-danger">{t('cancelledBecause', { reason: order.cancelReason ?? '' })}</p>
                  ) : (
                    canOrder && (
                      <div>
                        <Button variant="ghost" size="sm" className="text-danger" onClick={() => setCancelling(order)}>
                          {t('cancelOrder')}
                        </Button>
                      </div>
                    )
                  )}
                </CardBody>
              </Card>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Cancelling says why: the order keeps its number, and the reason answers the accountant. */
function CancelDialog({ worksiteId, order, onClose }: { worksiteId: string; order: IPurchaseOrder; onClose: () => void }) {
  const t = useTranslations('purchases');
  const cancel = useCancelPurchaseOrder(worksiteId);
  const [reason, setReason] = useState('');

  return (
    <Dialog
      open
      title={t('cancelTitle', { reference: order.reference })}
      closeLabel={t('close')}
      onClose={onClose}
      busy={cancel.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={cancel.isPending}>
            {t('keepOrder')}
          </Button>
          <Button
            variant="danger"
            loading={cancel.isPending}
            disabled={!reason.trim()}
            onClick={() => cancel.mutate({ id: order.id, data: { reason: reason.trim() } }, { onSuccess: onClose })}
          >
            {t('cancelOrder')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">{t('cancelDescription')}</p>
        {cancel.isError && <Alert tone="danger">{t('cancelFailed')}</Alert>}
        <Field label={t('cancelReason')} required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
      </div>
    </Dialog>
  );
}
