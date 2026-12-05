import { RequireSession } from '@/features/auth';
import { MeasurementScreen } from '../../worksite-screens';

/** One measurement statement: its lines, and what the caller may do with it. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireSession>
      <MeasurementScreen id={id} />
    </RequireSession>
  );
}
