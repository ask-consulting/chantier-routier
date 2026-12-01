import { RequireSession } from '@/features/auth';
import { NotificationsPage } from '@/features/notifications';

/** What concerns the reader. */
export default function Notifications() {
  return (
    <RequireSession>
      <NotificationsPage />
    </RequireSession>
  );
}
