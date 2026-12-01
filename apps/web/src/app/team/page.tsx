import { RequireSession } from '@/features/auth';
import { TeamPage } from '@/features/team';

/** The morning roll call. A route file mounts a screen and holds nothing else. */
export default function Team() {
  return (
    <RequireSession>
      <TeamPage />
    </RequireSession>
  );
}
