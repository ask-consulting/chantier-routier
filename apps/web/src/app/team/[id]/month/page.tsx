import { Suspense } from 'react';
import { RequireSession } from '@/features/auth';
import { WorkerMonthScreen } from '../../../worksite-screens';

/** A worker's month of roll call on the current worksite; the month is in `?month=YYYY-MM`. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireSession>
      {/* The month is read from the address on the client. */}
      <Suspense>
        <WorkerMonthScreen workerId={id} />
      </Suspense>
    </RequireSession>
  );
}
