import { ACTIVITY_FEED_READY } from '@/features/activity/ready';
import { FeedScreen } from '@/features/feed/ui/feed-screen';
import { MyDay } from '@/features/my-day/my-day';
import { Screen } from '@/shared/ui/kit';

/**
 * The home: the foreman's day, real. The demo feed under it, with no API behind
 * it, is gone once the real activity feed is open (docs/26): nothing invented is shown.
 */
export default function Home() {
  return ACTIVITY_FEED_READY ? (
    <Screen>
      <MyDay />
    </Screen>
  ) : (
    <FeedScreen header={<MyDay />} />
  );
}
