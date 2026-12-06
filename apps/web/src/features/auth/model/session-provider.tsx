'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { IUser } from '@chantia/shared';
import { ApiError, setAccessToken, setSessionRefresher } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import * as authApi from '../api/auth.api';
import type { SessionResponse } from '../api/auth.api';

interface SessionContextValue {
  user: IUser | null;
  /** False only while the first refresh is in flight, on page load. */
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  /** `code`: the one sent to the invited address (#126). */
  acceptInvitation: (token: string, code: string, password: string, name: { firstName: string; lastName: string }) => Promise<void>;
  /** With the password the person already has: the invitation's address is sent back. */
  acceptInvitationWithExistingAccount: (token: string, code: string, email: string, password: string) => Promise<void>;
  /** This browser's session moves to another of one's accounts; the page starts again there. */
  switchAccount: (accountId: string) => Promise<void>;
  /**
   * Aborted as this session ends here — a switch, a sign-out — before another
   * one takes its place: work started under it (a photo being sent, the
   * expense after it) stops, never to go on under the next account.
   */
  sessionSignal: () => AbortSignal;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

/**
 * Holds the session for the whole application.
 *
 * The access token never leaves this module's memory: it is handed to the API
 * client and kept nowhere else. It dies with the tab, and the first thing this
 * provider does on mount is ask Next to rebuild one from the httpOnly cookie.
 *
 * That initial round-trip is why `loading` exists — without it every guarded
 * page would flash its empty state before the session arrives.
 *
 * What this context deliberately does **not** expose is a `can()` helper. That
 * question belongs to `use-permissions.ts`, and having it in one place only is
 * what stops two answers from drifting apart.
 */
export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<IUser | null>(null);
  const [loading, setLoading] = useState(true);
  /** Deduplicates concurrent refreshes: five parallel 401s must renew once. */
  const inFlight = useRef<Promise<string | null> | null>(null);

  const apply = useCallback((session: SessionResponse | null) => {
    setAccessToken(session?.accessToken ?? null);
    setCurrency(session?.currency);
    setUser(session?.user ?? null);
  }, []);

  const refresh = useCallback(async (): Promise<string | null> => {
    if (inFlight.current) {
      return inFlight.current;
    }
    inFlight.current = authApi
      .refreshSession()
      .then((session) => {
        apply(session);
        return session.accessToken;
      })
      .catch(() => {
        apply(null);
        return null;
      })
      .finally(() => {
        inFlight.current = null;
      });
    return inFlight.current;
  }, [apply]);

  // Rebuild the session on load, then keep it alive. The access token lasts five
  // minutes; renewing a minute early means a call is never made with a token
  // that expires mid-flight.
  useEffect(() => {
    setSessionRefresher(refresh);
    void refresh().finally(() => setLoading(false));

    const timer = setInterval(() => void refresh(), 4 * 60 * 1000);
    return () => {
      clearInterval(timer);
      setSessionRefresher(null);
    };
  }, [refresh]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      apply(await authApi.signIn(email, password));
      // The server also set the language cookie from the profile; a reload is
      // what makes the next render pick it up.
      window.location.assign('/');
    },
    [apply],
  );

  const acceptInvitation = useCallback(
    async (token: string, code: string, password: string, name: { firstName: string; lastName: string }) => {
      apply(await authApi.acceptInvitation(token, code, password, name));
      window.location.assign('/');
    },
    [apply],
  );

  const acceptInvitationWithExistingAccount = useCallback(
    async (token: string, code: string, email: string, password: string) => {
      apply(await authApi.acceptInvitationWithExistingAccount(token, code, email, password));
      window.location.assign('/');
    },
    [apply],
  );

  /** Aborted when this session ends here, then renewed for the next. */
  const ending = useRef(new AbortController());
  const sessionSignal = useCallback(() => ending.current.signal, []);

  const switchAccount = useCallback(
    async (accountId: string) => {
      let session: SessionResponse;
      try {
        session = await authApi.switchAccount(accountId);
      } catch (error) {
        // The access token ran out while the menu stayed open: renew it once,
        // then try again — the handler's own refresh does not cover this call.
        if (!(error instanceof ApiError && error.status === 401) || !(await refresh())) {
          throw error;
        }
        session = await authApi.switchAccount(accountId);
      }
      // What was under way for this account stops before the next one is in place.
      ending.current.abort();
      ending.current = new AbortController();
      apply(session);
      // A full load: nothing of the other company's data stays in memory.
      window.location.assign('/');
    },
    [apply, refresh],
  );

  const signOut = useCallback(async () => {
    ending.current.abort();
    ending.current = new AbortController();
    // The refresh cookie names the session to end: nothing to renew first,
    // however long the tab slept.
    await authApi.signOut().catch(() => undefined);
    apply(null);
    window.location.assign('/login');
  }, [apply]);

  return (
    <SessionContext.Provider
      value={{ user, loading, signIn, acceptInvitation, acceptInvitationWithExistingAccount, switchAccount, signOut, sessionSignal }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) {
    throw new Error('useSession must be used inside a SessionProvider');
  }
  return context;
}
