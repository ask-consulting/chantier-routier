import { RequireSession } from '@/features/auth';
import { FeedScreen } from '../feed-screen';

/** The activity feed. Demonstration data: once the API stores posts, it joins the worksite's home. */
export default function Page() {
  return (
    <RequireSession>
      <FeedScreen />
    </RequireSession>
  );
}
