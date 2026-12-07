import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { REIMBURSEMENTS_READY, ReimbursementsScreen } from '@/features/reimbursements';

/** What the company owes those who paid from their own pocket (docs/21, step E); the person is in the address. */
export default function Page() {
  // Not before its routes are served (E1).
  if (!REIMBURSEMENTS_READY) {
    notFound();
  }
  return (
    <Suspense>
      <ReimbursementsScreen />
    </Suspense>
  );
}
