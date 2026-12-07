import { RequireSession } from '@/features/auth';
import { PurchaseOrderPage } from '@/features/purchases';

/** One purchase order, and what came against it. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireSession>
      <PurchaseOrderPage orderId={id} />
    </RequireSession>
  );
}
