import { RequireSession } from '@/features/auth';
import { TeamScreen } from '../worksite-screens';

/** The roll call of the current worksite. */
export default function Page() {
  return (
    <RequireSession>
      <TeamScreen />
    </RequireSession>
  );
}
