import { RequireSession } from '@/features/auth';
import { TeamScreen } from './team-screen';

/** The morning roll call, on the reader's worksites. */
export default function Team() {
  return (
    <RequireSession>
      <TeamScreen />
    </RequireSession>
  );
}
