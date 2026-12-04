import { RequireSession } from '@/features/auth';
import { PurchasesScreen } from '../worksite-screens';

/** The current worksite's purchase orders. The suppliers are in Paramètres. */
export default function Page() {
  return (
    <RequireSession>
      <PurchasesScreen />
    </RequireSession>
  );
}
