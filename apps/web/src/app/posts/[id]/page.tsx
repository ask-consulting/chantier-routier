import { notFound } from 'next/navigation';
import { RequireSession } from '@/features/auth';
import { ACTIVITY_FEED_READY } from '@/features/activity';
import { PostPage } from '@/features/feed';

/** One post and its comments. */
export default async function Post({ params }: { params: Promise<{ id: string }> }) {
  // A demo with no API behind it: gone once the real feed is open (docs/26).
  if (ACTIVITY_FEED_READY) {
    notFound();
  }
  const { id } = await params;
  return (
    <RequireSession>
      <PostPage postId={id} />
    </RequireSession>
  );
}
