'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import type { IUser } from '@chantia/shared';
import { ApiError, setAccessToken, setSessionRefresher } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import * as authApi from '../api/auth.api';
import type { SessionResponse } from '../api/auth.api';

/** What the sign-in screen may say after a sign-out: a closed list. */
export const SIGN_OUT_NOTICES = ['passwordChanged', 'passwordUnsure'] as const;
export type SignOutNotice = (typeof SIGN_OUT_NOTICES)[number];

interface SessionContextValue {
  user: IUser | null;
  /** False only while the first refresh is in flight, on page load. */
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  /** « Essayer la démo »: a session on the demonstration's account, for a browser with none. */
  enterDemo: () => Promise<void>;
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
  /**
   * Ends the session, here and at the API. `notice`: what the sign-in screen
   * says next — a fixed word, never an address.
   */
  signOut: (options?: { notice?: SignOutNotice }) => Promise<void>;
  /**
   * The person is leaving — a password change ends every session at the API
   * before it answers. From now on a renewal refused does not end the session
   * here as « expired »: the sign-out that follows says what it was.
   * Returns a ticket, or null when someone is leaving already (a second
   * click): the caller then does nothing. `stay(ticket)` takes back that
   * leave only, after a refusal.
   */
  leave: () => number | null;
  stay: (ticket: number) => void;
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
  /**
   * The ticket of the leave under way, or null. While set, a refused renewal
   * changes nothing here, and no switch of company starts.
   */
  const leaving = useRef<number | null>(null);
  const tickets = useRef(0);
  /** A switch of company under way: no password change starts meanwhile. */
  const switching = useRef(false);

  const router = useRouter();
  const queryClient = useQueryClient();
  /**
   * Counts the sessions opened here (sign-in, invitation, demonstration). A
   * renewal that started before one of them must not undo it when it answers.
   */
  const opened = useRef(0);

  const apply = useCallback((session: SessionResponse | null) => {
    setAccessToken(session?.accessToken ?? null, session?.expiresIn);
    setCurrency(session?.currency);
    setUser(session?.user ?? null);
  }, []);

  const refresh = useCallback(async (): Promise<string | null> => {
    if (inFlight.current) {
      return inFlight.current;
    }
    const before = opened.current;
    inFlight.current = authApi
      .refreshSession()
      .then((session) => {
        if (opened.current === before) {
          apply(session);
        }
        return session.accessToken;
      })
      .catch(() => {
        // Leaving: the session ended at the API on purpose — kept here until
        // the sign-out, which says why. A session opened meanwhile stays.
        if (leaving.current === null && opened.current === before) {
          apply(null);
        }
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

  /**
   * A session just opened: its access token is already here, in memory. The
   * first page is reached without a reload, so it is not renewed at once — one
   * call fewer when a session starts. `refresh()` re-renders the server's part
   * with the language cookie the sign-in may have set.
   */
  const enter = useCallback(
    (session: SessionResponse) => {
      opened.current += 1;
      // Nothing read under another session stays: the cache starts empty
      // before the new one is in place.
      queryClient.clear();
      apply(session);
      router.replace('/');
      router.refresh();
    },
    [apply, router, queryClient],
  );

  const signIn = useCallback(
    async (email: string, password: string) => {
      enter(await authApi.signIn(email, password));
    },
    [enter],
  );

  const enterDemo = useCallback(async () => {
    enter(await authApi.enterDemo());
  }, [enter]);

  const acceptInvitation = useCallback(
    async (token: string, code: string, password: string, name: { firstName: string; lastName: string }) => {
      enter(await authApi.acceptInvitation(token, code, password, name));
    },
    [enter],
  );

  const acceptInvitationWithExistingAccount = useCallback(
    async (token: string, code: string, email: string, password: string) => {
      enter(await authApi.acceptInvitationWithExistingAccount(token, code, email, password));
    },
    [enter],
  );

  /** Aborted when this session ends here, then renewed for the next. */
  const ending = useRef(new AbortController());
  const sessionSignal = useCallback(() => ending.current.signal, []);

  const switchAccount = useCallback(
    async (accountId: string) => {
      // Leaving: every session is being ended at the API — no new one opens now.
      if (leaving.current !== null) {
        return;
      }
      // Switching, from now: no password change starts under this account,
      // to land under the next one.
      switching.current = true;
      // What was under way for this account stops before the switch is even
      // asked: nothing started here may land once the next account is in
      // place. A switch refused leaves a fresh signal, for what comes next.
      ending.current.abort();
      ending.current = new AbortController();
      let session: SessionResponse;
      try {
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
      } catch (error) {
        // Not switched: the account stays, and with it what one may do on it.
        switching.current = false;
        throw error;
      }
      queryClient.clear();
      apply(session);
      // A full load as well: nothing of the other company's data stays in memory.
      window.location.assign('/');
    },
    [apply, refresh, queryClient],
  );

  const leave = useCallback((): number | null => {
    // Someone leaving already, or a switch of company under way: no second departure.
    if (leaving.current !== null || switching.current) {
      return null;
    }
    tickets.current += 1;
    leaving.current = tickets.current;
    return leaving.current;
  }, []);
  const stay = useCallback((ticket: number) => {
    // That leave only: never one started since, nor none.
    if (leaving.current === ticket) {
      leaving.current = null;
    }
  }, []);

  const signOut = useCallback(async (options?: { notice?: SignOutNotice }) => {
    // What was under way for this session stops first.
    ending.current.abort();
    ending.current = new AbortController();
    // The refresh cookie names the session to end: nothing to renew first,
    // however long the tab slept.
    await authApi.signOut().catch(() => undefined);
    // The way out first, then the session forgotten: the guard of the page
    // must not send to /login without what the sign-in screen is to say.
    window.location.assign(options?.notice ? `/login?notice=${options.notice}` : '/login');
    queryClient.clear();
    apply(null);
  }, [apply, queryClient]);

  return (
    <SessionContext.Provider
      value={{ user, loading, signIn, enterDemo, acceptInvitation, acceptInvitationWithExistingAccount, switchAccount, signOut, sessionSignal, leave, stay }}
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
