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
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function PurchaseOrderPage({ orderId }: { orderId: string }) {
  const t = useTranslations('purchases');
  // Only an id names an order: anything else (a link cut short) is not found, without asking.
  const named = UUID.test(orderId);
  const order = usePurchaseOrder(orderId, named);
  const deliveries = useOrderDeliveries(order.data?.worksiteId, orderId);
  const status = order.error instanceof ApiError ? order.error.status : undefined;

  return (
    <div className="flex flex-col gap-section">
      <Link href="/purchases" className="flex items-center gap-1 text-sm font-medium">
        <BackIcon className="size-4 rtl:rotate-180" aria-hidden />
        {t('backToOrders')}
      </Link>
      {named && order.isPending && <Skeleton className="h-40" />}
      {(!named || order.isError) && (
        // The API's 404: unknown, another company's, or a worksite the reader does not see — nothing told apart.
        // Its 403: a worksite seen, without the right to read its purchases.
        <Alert tone="danger">{t(!named || status === 404 ? 'orderNotFound' : status === 403 ? 'orderForbidden' : 'orderLoadError')}</Alert>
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
