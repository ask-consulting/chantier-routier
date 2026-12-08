import { RequireSession } from '@/features/auth';
import { EquipmentScreen } from '../worksite-screens';

/** The machines booked on the current worksite. The fleet itself is in Paramètres. */
export default function Page() {
  return (
    <RequireSession>
      <EquipmentScreen />
    </RequireSession>
  );
}
