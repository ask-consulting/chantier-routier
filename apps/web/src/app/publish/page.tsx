import { notFound } from 'next/navigation';
import { RequireSession } from '@/features/auth';
import { ACTIVITY_FEED_READY } from '@/features/activity';
import { PublishPage } from '@/features/feed';

/** Posting a photo or news from a worksite. */
export default function Publish() {
  // A demo with no API behind it: gone once the real feed is open (docs/26).
  if (ACTIVITY_FEED_READY) {
    notFound();
  }
  return (
    <RequireSession>
      <PublishPage />
    </RequireSession>
  );
}
