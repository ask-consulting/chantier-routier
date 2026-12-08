import { RequireSession } from '@/features/auth';
import { PostPage } from '@/features/feed';

/** One post and its comments. */
export default async function Post({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireSession>
      <PostPage postId={id} />
    </RequireSession>
  );
}
