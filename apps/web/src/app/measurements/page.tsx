import { RequireSession } from '@/features/auth';
import { MeasurementsScreen } from '../worksite-screens';

/** The current worksite's measurement statements (attachements). */
export default function Page() {
  return (
    <RequireSession>
      <MeasurementsScreen />
    </RequireSession>
  );
}
