import { RequireSession } from '@/features/auth';
import { JournalScreen } from '../worksite-screens';

/** The current worksite's journal. */
export default function Page() {
  return (
    <RequireSession>
      <JournalScreen />
    </RequireSession>
  );
}
