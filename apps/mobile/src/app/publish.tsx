import { Redirect } from 'expo-router';
import { ACTIVITY_FEED_READY } from '@/features/activity/ready';
import { PublishScreen } from '@/features/feed/ui/publish-screen';

// A demo with no API behind it: gone once the real activity feed is open (docs/26).
export default function Publish() {
  return ACTIVITY_FEED_READY ? <Redirect href="/" /> : <PublishScreen />;
}
