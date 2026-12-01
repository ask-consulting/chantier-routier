import { RequireSession } from '@/features/auth';
import { MemberPage } from '@/features/team';

/** One worker's page. */
export default async function Member({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireSession>
      <MemberPage memberId={id} />
    </RequireSession>
  );
}
