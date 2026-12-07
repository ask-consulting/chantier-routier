import { FeedScreen } from '@/features/feed/ui/feed-screen';
import { MyDay } from '@/features/my-day/my-day';

/** The home: the foreman's day first, real; then the feed, still a preview. */
export default function Home() {
  return <FeedScreen header={<MyDay />} />;
}
