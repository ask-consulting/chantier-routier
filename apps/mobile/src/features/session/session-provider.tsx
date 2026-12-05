import type { IUser } from '@chantia/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { onSessionEnded, renewOnForeground, restoreSession, signOut as endHere, type SessionEnd } from '@/shared/api/session';
import { fetchMe, openDemo, signIn as signInWith } from './api';

export type SessionStatus = 'loading' | 'signed-out' | 'signed-in';

interface SessionValue {
  status: SessionStatus;
  user: IUser | null;
  /** Why the last session ended, when it was not the person's choice — said once on the sign-in screen. */
  ended: SessionEnd | null;
  signIn(email: string, password: string): Promise<void>;
  openDemo(): Promise<void>;
  signOut(): Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

/**
 * Who is signed in on this phone. At start-up, the stored session is restored
 * (or not); back in the foreground, the token is renewed if it ran out; and
 * whenever the session ends — signed out, expired, revoked, the account
 * disabled — everything of it goes: the person is back on the sign-in screen,
 * and the screens behind it are gone with the navigation's protected group.
 */
export function SessionProvider({ children, onEnded }: { children: ReactNode; onEnded?: (reason: SessionEnd) => void }) {
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [user, setUser] = useState<IUser | null>(null);
  const [ended, setEnded] = useState<SessionEnd | null>(null);
  // Set when the session ends, cleared when a new one opens.
  const over = useRef(false);

  useEffect(() => {
    // One end per session, whatever is told: a session refused by the API and
    // then signed out is told twice (« expired », then « signed-out ») — the
    // first word stays, and what clears the cache and the screens runs once.
    const stopEnded = onSessionEnded((reason) => {
      if (over.current) {
        return;
      }
      over.current = true;
      setUser(null);
      setStatus('signed-out');
      setEnded(reason === 'expired' ? reason : null);
      onEnded?.(reason);
    });
    const stopForeground = renewOnForeground();
    let live = true;
    restoreSession()
      .then(async (restored) => (restored ? fetchMe() : null))
      .catch(() => null)
      .then((me) => {
        if (!live) {
          return;
        }
        setUser(me);
        setStatus(me ? 'signed-in' : 'signed-out');
      });
    return () => {
      live = false;
      stopEnded();
      stopForeground();
    };
  }, [onEnded]);

  const signIn = useCallback(async (email: string, password: string) => {
    const me = await signInWith(email, password);
    over.current = false;
    setEnded(null);
    setUser(me);
    setStatus('signed-in');
  }, []);

  const demo = useCallback(async () => {
    const me = await openDemo();
    over.current = false;
    setEnded(null);
    setUser(me);
    setStatus('signed-in');
  }, []);

  const value = useMemo<SessionValue>(
    () => ({ status, user, ended, signIn, openDemo: demo, signOut: endHere }),
    [status, user, ended, signIn, demo],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) {
    throw new Error('useSession outside SessionProvider');
  }
  return value;
}
