import { RequireSession } from '@/features/auth';
import { ExpensesScreen } from '../worksite-screens';

/** The current worksite's expenses. */
export default function Page() {
  return (
    <RequireSession>
      <ExpensesScreen />
    </RequireSession>
  );
}
