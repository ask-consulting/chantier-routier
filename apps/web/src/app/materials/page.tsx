import { RequireSession } from '@/features/auth';
import { MaterialsScreen } from '../worksite-screens';

/** The materials planned on the current worksite's tasks. The catalogue is in Paramètres. */
export default function Page() {
  return (
    <RequireSession>
      <MaterialsScreen />
    </RequireSession>
  );
}
