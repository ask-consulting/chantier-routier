import { RequireSession } from '@/features/auth';
import { PublishPage } from '@/features/feed';

/** Posting a photo or news from a worksite. */
export default function Publish() {
  return (
    <RequireSession>
      <PublishPage />
    </RequireSession>
  );
}
