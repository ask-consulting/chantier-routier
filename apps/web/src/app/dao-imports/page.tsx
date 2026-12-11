import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { RequireSession } from '@/features/auth';
import { ClientSelect } from '@/features/clients';
import { DAO_IMPORTS_READY, DaoImportsScreen } from '@/features/dao-imports';

/** A tender read into a draft, and the drafts left to take up again (docs/28, screen 0); the draft is in the address. */
export default function Page() {
  // Not before the reading is served (docs/29, PR 3).
  if (!DAO_IMPORTS_READY) {
    notFound();
  }
  return (
    <RequireSession>
      <Suspense>
        <DaoImportsScreen ClientPicker={ClientSelect} />
      </Suspense>
    </RequireSession>
  );
}
