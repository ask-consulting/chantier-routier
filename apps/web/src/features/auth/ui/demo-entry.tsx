'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Skeleton } from '@/shared/ui';
import { useSession } from '../model/session-provider';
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
  const { user, loading, unreachable, enterDemo } = useSession();
  const router = useRouter();
  const asked = useRef(false);

  useEffect(() => {
    // No answer yet: someone may be signed in here, and their session must not be crossed.
    if (loading || unreachable || asked.current) {
      return;
    }
    asked.current = true;
    if (user) {
      router.replace('/');
      return;
    }
    enterDemo().catch(() => router.replace('/login'));
  }, [loading, unreachable, user, enterDemo, router]);

  if (!loading && unreachable) {
    return (
      <div className="p-8">
        <ServerSilent />
      </div>
    );
  }

  return <Skeleton className="m-8 h-40" aria-busy />;
}
