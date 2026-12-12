import { notFound } from 'next/navigation';
import { RequireSession } from '@/features/auth';
import { ACTIVITY_FEED_READY } from '@/features/activity';
import { FeedScreen } from '../feed-screen';

/** The activity feed. Demonstration data: once the API stores posts, it joins the worksite's home. */
export default function Page() {
  // A demo with no API behind it: gone once the real feed is open (docs/26).
  if (ACTIVITY_FEED_READY) {
    notFound();
  }
  return (
    <RequireSession>
      <FeedScreen />
    </RequireSession>
  );
}
