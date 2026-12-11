import { Redirect, useLocalSearchParams } from 'expo-router';
import { ACTIVITY_FEED_READY } from '@/features/activity/ready';
import { PostScreen } from '@/features/feed/ui/post-screen';

// A demo with no API behind it: gone once the real activity feed is open (docs/26).
export default function Post() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return ACTIVITY_FEED_READY ? <Redirect href="/" /> : <PostScreen id={id} />;
}
