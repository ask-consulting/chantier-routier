'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Permission } from '@chantia/shared';
import { Alert, Button, EmptyState, Skeleton } from '@/shared/ui';
import { CreateIcon } from '@/shared/lib/icons';
import { usePermission } from '@/features/auth';
import { usePurchaseOrders } from '../api/purchase.queries';
import { OrderCard } from './order-card';
import { PurchaseOrderDrawer, type MaterialPickerComponent } from './purchase-order-drawer';

export type { MaterialPickerComponent };

/**
 * A worksite's purchase orders, newest first. Prices show only when the API
 * sent them — it withholds them from a caller without `budget:read` there, so
 * a foreman sees what is coming and how much, never what it cost.
 *
 * What came against an order, delivery by delivery, is on the order's own
 * page: the list reads no delivery, however many the worksite has had.
 */
export function PurchaseOrders({
  worksiteId,
  MaterialPicker,
}: {
  worksiteId: string;
  MaterialPicker: MaterialPickerComponent;
}) {
  const t = useTranslations('purchases');
  const orders = usePurchaseOrders(worksiteId);
  const [creating, setCreating] = useState(false);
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

      {orders.isPending && <Skeleton className="h-24" />}
      {orders.isError && <Alert tone="danger">{t('loadError')}</Alert>}
      {orders.data?.length === 0 && (
        <EmptyState title={t('emptyTitle')} description={t('emptyDescription')} action={create} />
      )}

      <ul className="flex flex-col gap-2">
        {orders.data?.map((order) => (
          <li key={order.id}>
            <OrderCard order={order} linked />
          </li>
        ))}
      </ul>
    </div>
  );
}
