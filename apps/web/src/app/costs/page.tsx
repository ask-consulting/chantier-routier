import { RequireSession } from '@/features/auth';
import { CostsScreen } from '../worksite-screens';

/** What the current worksite has cost, against its budget. */
export default function Page() {
  return (
    <RequireSession>
      <CostsScreen />
    </RequireSession>
  );
}
