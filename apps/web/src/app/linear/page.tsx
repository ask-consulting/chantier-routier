import { RequireSession } from '@/features/auth';
import { LinearScreen } from '../worksite-screens';

/** The current worksite along the road: planned against done, PK by PK. */
export default function Page() {
  return (
    <RequireSession>
      <LinearScreen />
    </RequireSession>
  );
}
