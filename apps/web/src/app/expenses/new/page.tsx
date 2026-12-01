import { RequireSession } from '@/features/auth';
import { NewExpensePage } from '@/features/expenses';

/** Entering an expense. */
export default function NewExpense() {
  return (
    <RequireSession>
      <NewExpensePage />
    </RequireSession>
  );
}
