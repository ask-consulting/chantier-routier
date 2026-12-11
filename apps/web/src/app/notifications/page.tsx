import { notFound } from 'next/navigation';
import { RequireSession } from '@/features/auth';
import { ACTIVITY_FEED_READY } from '@/features/activity';
import { NotificationsPage } from '@/features/notifications';

/** What concerns the reader. */
export default function Notifications() {
  // A demo with no API behind it: gone once the real feed is open (docs/26).
  if (ACTIVITY_FEED_READY) {
    notFound();
  }
  return (
    <RequireSession>
      <NotificationsPage />
    </RequireSession>
  );
}
