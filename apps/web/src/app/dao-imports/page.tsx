import { Suspense } from 'react';
import { RequireSession } from '@/features/auth';
import { DaoImportsScreen } from '@/features/dao-imports';

/** A tender read into a draft, and the drafts left to take up again (docs/28, screen 0); the draft is in the address. */
export default function Page() {
  return (
    <RequireSession>
      <Suspense>
        <DaoImportsScreen />
      </Suspense>
    </RequireSession>
  );
}
