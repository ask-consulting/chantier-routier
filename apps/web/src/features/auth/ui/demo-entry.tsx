'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ApiError } from '@/shared/api/http-client';
import { savedNothing } from '@/shared/lib/request-id';
import { Skeleton } from '@/shared/ui';
import { retryWait, useSession } from '../model/session-provider';
import { SlowAnswer } from './slow-answer';
import { ServerSilent, SilentNotice } from './server-silent';

/** Tries left without an answer, whether the last met the API's limit, and whether one is under way again. */
interface Unanswered {
  tries: number;
  limited: boolean;
  asking: boolean;
}

/**
 * `/demo`, the showcase's « Essayer la démo »: once the session of this
 * browser is known, someone signed in goes to the app; anyone else gets the
 * demonstration's session, then the app — or the sign-in page when this
 * deployment has no demonstration.
 *
 * Asked only once the page's own session check has answered: the two never
 * cross. A server that does not answer says nothing of the demonstration: the
 * page stays, says so, and asks again — the session first, which another tab
 * may have opened meanwhile.
 */
export function DemoEntry() {
  const { user, loading, silence, enterDemo, retrySession } = useSession();
  const router = useRouter();
  /** The tries asked for, and the last one made. */
  const [round, setRound] = useState(1);
  const asked = useRef(0);
  /** A session found already open, read once: not there still, the sign-in page rather than round again. */
  const readOpened = useRef(false);
  const [unanswered, setUnanswered] = useState<Unanswered | null>(null);

  const again = useCallback(async () => {
    setUnanswered((was) => was && { ...was, asking: true });
    await retrySession();
    setRound((times) => times + 1);
  }, [retrySession]);

  useEffect(() => {
    // No answer yet: someone may be signed in here, and their session must not be crossed.
    if (loading || silence !== null || asked.current === round) {
      return;
    }
    asked.current = round;
    if (user) {
      router.replace('/');
      return;
    }
    enterDemo().catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 409 && !readOpened.current) {
        // Opened meanwhile, in another tab: it is read, then the app — never the sign-in page.
        readOpened.current = true;
        void again();
        return;
      }
      const limited = error instanceof ApiError && error.status === 429;
      if (savedNothing(error) && !limited) {
        router.replace('/login');
        return;
      }
      setUnanswered((was) => ({ tries: (was?.tries ?? 0) + 1, limited, asking: false }));
    });
  }, [loading, silence, user, enterDemo, router, round, again]);

  useEffect(() => {
    if (!unanswered || unanswered.asking) {
      return;
    }
    const retry = () => void again();
    const timer = setTimeout(retry, retryWait(unanswered.tries, unanswered.limited));
    window.addEventListener('online', retry);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', retry);
    };
  }, [unanswered, again]);

  if (!loading && silence !== null) {
    return (
      <div className="p-8">
        <ServerSilent />
      </div>
    );
  }

  if (unanswered && user === null) {
    return (
      <div className="p-8">
        <SilentNotice now={unanswered.asking ? 'asking' : 'failed'} onRetry={() => void again()} />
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
