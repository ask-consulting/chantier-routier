import { RequireSession } from '@/features/auth';
import { PlanningScreen } from '../worksite-screens';

/** The current worksite's planning, from the plan library to the Gantt chart. */
export default function Page() {
  return (
    <RequireSession>
      <PlanningScreen />
    </RequireSession>
  );
}
