import { Redirect } from 'expo-router';
import { ACTIVITY_FEED_READY } from '@/features/activity/ready';
import { NotificationsScreen } from '@/features/notifications/ui/notifications-screen';

// A demo with no API behind it: gone once the real activity feed is open (docs/26).
export default function Notifications() {
  return ACTIVITY_FEED_READY ? <Redirect href="/" /> : <NotificationsScreen />;
}
