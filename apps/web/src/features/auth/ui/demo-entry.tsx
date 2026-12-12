'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Skeleton } from '@/shared/ui';
import { useSession } from '../model/session-provider';
import { SlowAnswer } from './slow-answer';
import { ServerSilent } from './server-silent';

/**
 * `/demo`, the showcase's « Essayer la démo »: once the session of this
 * browser is known, someone signed in goes to the app; anyone else gets the
 * demonstration's session, then the app — or the sign-in page when this
 * deployment has no demonstration.
 *
 * Asked only once the page's own session check has answered: the two never
 * cross.
 */
export function DemoEntry() {
  const { user, loading, silence, enterDemo } = useSession();
  const router = useRouter();
  const asked = useRef(false);

  useEffect(() => {
    // No answer yet: someone may be signed in here, and their session must not be crossed.
    if (loading || silence !== null || asked.current) {
      return;
    }
    asked.current = true;
    if (user) {
      router.replace('/');
      return;
    }
    enterDemo().catch(() => router.replace('/login'));
  }, [loading, silence, user, enterDemo, router]);

  if (!loading && silence !== null) {
    return (
      <div className="p-8">
        <ServerSilent />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 p-8">
      <SlowAnswer pending={!loading && user === null} />
      <Skeleton className="h-40" aria-busy />
    </div>
  );
}
