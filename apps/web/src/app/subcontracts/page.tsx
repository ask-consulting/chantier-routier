import { notFound } from 'next/navigation';
import { RequireSession } from '@/features/auth';
import { SUBCONTRACTS_READY } from '@/features/subcontracts';
import { SubcontractsScreen } from '../worksite-screens';

/** The current worksite's subcontracts (docs/35). Not found while its flag is closed. */
export default function Page() {
  if (!SUBCONTRACTS_READY) {
    notFound();
  }
  return (
    <RequireSession>
      <SubcontractsScreen />
    </RequireSession>
  );
}
