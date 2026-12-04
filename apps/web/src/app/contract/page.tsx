import { RequireSession } from '@/features/auth';
import { ContractScreen } from '../worksite-screens';

/** The current worksite's schedule of items, and the quantities done on it. */
export default function Page() {
  return (
    <RequireSession>
      <ContractScreen />
    </RequireSession>
  );
}
