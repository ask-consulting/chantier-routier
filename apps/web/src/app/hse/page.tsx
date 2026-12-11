import { notFound } from 'next/navigation';
import { RequireSession } from '@/features/auth';
import { HSE_READY } from '@/features/hse';
import { HseScreen } from '../worksite-screens';

/** The current worksite's safety reports (docs/36). */
export default function Page() {
  // Not before the API serves them, and the legal opinion is in (docs/36 §8).
  if (!HSE_READY) {
    notFound();
  }
  return (
    <RequireSession>
      <HseScreen />
    </RequireSession>
  );
}
