import { RequireSession } from '@/features/auth';
import { NewExpenseScreen } from '../../worksite-screens';

/** Entering an expense of the current worksite. */
export default function NewExpense() {
  return (
    <RequireSession>
      <NewExpenseScreen />
    </RequireSession>
  );
}
