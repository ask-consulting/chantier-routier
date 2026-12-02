import { RequireSession } from '@/features/auth';
import { OpenWorksite } from '@/features/my-worksites';

/**
 * A link to one worksite — from a notification, the list in Paramètres or an
 * old bookmark: it becomes the current worksite, and its home opens.
 */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireSession>
      <OpenWorksite id={id} />
    </RequireSession>
  );
}
