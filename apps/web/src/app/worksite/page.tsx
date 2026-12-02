import { RequireSession } from '@/features/auth';
import { WorksiteSettingsScreen } from '../worksite-screens';

/** « Réglages du chantier »: the current worksite's own facts, its team and its client's contacts. */
export default function Page() {
  return (
    <RequireSession>
      <WorksiteSettingsScreen />
    </RequireSession>
  );
}
