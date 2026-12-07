'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Alert, Skeleton } from '@/shared/ui';
import { BackIcon } from '@/shared/lib/icons';
import { ApiError } from '@/shared/api/http-client';
import { useOrderDeliveries, usePurchaseOrder } from '../api/purchase.queries';
import { OrderCard } from './order-card';
import { OrderDeliveries } from './order-deliveries';

/**
 * One purchase order on its own: the order as on the list, then what came
 * against it, delivery by delivery, with the photo of each supplier's note.
 * Its deliveries only — `?purchaseOrderId=` — not every one of the worksite.
 */
export function PurchaseOrderPage({ orderId }: { orderId: string }) {
  const t = useTranslations('purchases');
  const order = usePurchaseOrder(orderId);
  const deliveries = useOrderDeliveries(order.data?.worksiteId, orderId);

  return (
    <div className="flex flex-col gap-section">
      <Link href="/purchases" className="flex items-center gap-1 text-sm font-medium">
        <BackIcon className="size-4 rtl:rotate-180" aria-hidden />
        {t('backToOrders')}
      </Link>
      {order.isPending && <Skeleton className="h-40" />}
      {order.isError && (
        // The API's 404: unknown, another company's, or a worksite the reader does not see.
        <Alert tone="danger">{t(order.error instanceof ApiError && order.error.status === 404 ? 'orderNotFound' : 'orderLoadError')}</Alert>
      )}
      {order.data && (
        <OrderCard order={order.data}>
          {deliveries.isPending && <Skeleton className="h-16" />}
          {deliveries.isError && <Alert tone="danger">{t('deliveriesLoadError')}</Alert>}
          {deliveries.data?.length === 0 && <p className="text-sm text-fg-muted">{t('noDeliveries')}</p>}
          {deliveries.data && <OrderDeliveries deliveries={deliveries.data} />}
        </OrderCard>
      )}
    </div>
  );
}
