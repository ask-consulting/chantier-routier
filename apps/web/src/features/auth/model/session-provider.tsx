'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import type { IUser } from '@chantia/shared';
import { ApiError, SessionUnreachableError, setAccessToken, setSessionRefresher, writesUnderWay } from '@/shared/api/http-client';
import { SLOW_AFTER_MS } from '@/shared/api/session-call';
import { setCurrency } from '@/shared/lib/currency';
import * as authApi from '../api/auth.api';
import type { SessionResponse } from '../api/auth.api';
import { joinTabs, OTHER_ACCOUNT, OTHER_ACCOUNT_UNSURE, type AccountTabs } from './account-tabs';

/** What the sign-in screen may say after a sign-out: a closed list. */
export const SIGN_OUT_NOTICES = ['passwordChanged', 'passwordUnsure'] as const;
export type SignOutNotice = (typeof SIGN_OUT_NOTICES)[number];

/** The API refused the session itself. Anything else — a cut, a limit, a fault — says nothing of it. */
const sessionRefused = (error: unknown): boolean => error instanceof ApiError && (error.status === 401 || error.status === 403);

interface SessionContextValue {
  user: IUser | null;
  /** False only while the first refresh is in flight, on page load. */
  loading: boolean;
  /**
   * Nobody here yet, and the server has not said who: the session may well be
   * kept. Null once it has. Asked again on its own, and by `retrySession`.
   */
  silence: Silence | null;
  retrySession: () => Promise<void>;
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

/**
 * Waits between two tries while the server cannot say whose session this is:
 * longer and longer, since every browser behind one address counts against the
 * same limit of the API. Past that limit, longer still: it lasts minutes.
 */
export const RETRY_AFTER_MS = [5_000, 15_000, 30_000, 60_000] as const;
export const RETRY_AFTER_LIMIT_MS = 5 * 60_000;
/** Asked for — « Réessayer », the network back — a try is immediate, but never closer than this to the last. */
export const RETRY_GAP_MS = 3_000;

/** A little later each, at random: tabs that stopped together must not ask together. */
export const retryWait = (tries: number, limited: boolean): number =>
  (limited ? RETRY_AFTER_LIMIT_MS : RETRY_AFTER_MS[Math.min(tries, RETRY_AFTER_MS.length) - 1]!) * (1 + Math.random() * 0.2);

/** `slow`: no answer yet, still waited for. `failed`: none came; asked again later. `asking`: being asked again. */
export type Silence = 'slow' | 'failed' | 'asking';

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
  /** Renewals in a row that said nothing of the session, where the last one is, and whether it met the API's limit. */
  const [unanswered, setUnanswered] = useState<{ tries: number; limited: boolean; now: Silence } | null>(null);
  const lastAsked = useRef(0);
  const askingAgain = useRef<Promise<void> | null>(null);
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

  /**
   * The last account this tab held, kept once its session has run out. The
   * tabs share one cookie: what a renewal brings back is the browser's
   * account, which another tab may have changed.
   */
  const held = useRef<string | null>(null);
  /** On the way to a full load: nothing more is put in place in this page. */
  const departing = useRef(false);

  const apply = useCallback((session: SessionResponse | null) => {
    setAccessToken(session?.accessToken ?? null, session?.expiresIn, session?.user.id);
    setCurrency(session?.currency);
    setUser(session?.user ?? null);
    setUnanswered(null);
    held.current = session?.user.id ?? held.current;
  }, []);

  /** Aborted when this session ends here, then renewed for the next. */
  const ending = useRef(new AbortController());
  const sessionSignal = useCallback(() => ending.current.signal, []);

  /**
   * Starts the page again at `url`, with nothing of this account left
   * meanwhile: no token, no work under way, no cache, no screen — it waits, as
   * on the first load, rather than sending to the sign-in page.
   */
  const startAgain = useCallback(
    (url: string) => {
      if (departing.current) {
        return;
      }
      departing.current = true;
      ending.current.abort();
      ending.current = new AbortController();
      window.location.assign(url);
      setLoading(true);
      queryClient.clear();
      apply(null);
    },
    [apply, queryClient],
  );

  /**
   * Another tab moved the browser to `account`, or signed out (null): this
   * one starts again, and says so. An invitation being read shows nothing of
   * the account: it stays, the account simply forgotten.
   */
  const accountGone = useCallback(
    (account: string | null) => {
      if (window.location.pathname.startsWith('/invitation')) {
        ending.current.abort();
        ending.current = new AbortController();
        queryClient.clear();
        apply(null);
        held.current = null;
        // The page stays without an account, whatever was on its way.
        opened.current += 1;
        return;
      }
      if (account === null) {
        startAgain('/login');
      } else if (switching.current) {
        // This tab's own switch of company, found by a renewal before its answer: nothing to say.
        startAgain('/');
      } else {
        // Asked before the cache is emptied; the second counts what goes without react-query.
        const unsure = queryClient.isMutating() > 0 || writesUnderWay();
        startAgain(`/?notice=${unsure ? OTHER_ACCOUNT_UNSURE : OTHER_ACCOUNT}`);
      }
    },
    [apply, startAgain, queryClient],
  );

  const refresh = useCallback(async (): Promise<string | null> => {
    if (inFlight.current) {
      return inFlight.current;
    }
    if (departing.current) {
      return null;
    }
    const before = opened.current;
    lastAsked.current = Date.now();
    setUnanswered((was) => was && { ...was, now: 'asking' });
    // Said, never given up: given up, the call would be served all the same, and its answer lost.
    // Waiting for another tab's call counts too: it is the same server that is slow.
    const slow = setTimeout(() => {
      if (opened.current === before && !departing.current) {
        setUnanswered((was) => ({ tries: was?.tries ?? 0, limited: false, now: 'slow' }));
        setLoading(false);
      }
    }, SLOW_AFTER_MS);
    inFlight.current = authApi
      .refreshSession()
      .then((session) => {
        // A session opened meanwhile stays: this one is not in place, nor is its token given to anyone.
        if (opened.current !== before || departing.current) {
          return null;
        }
        if (held.current !== null && held.current !== session.user.id) {
          accountGone(session.user.id);
          return null;
        }
        apply(session);
        return session.accessToken;
      })
      .catch((error: unknown) => {
        // Not an answer about the session: the screen and what is typed on it
        // stay, and the next call tries again. Said apart from a session over:
        // whoever asked must not take it for one.
        if (!sessionRefused(error)) {
          if (opened.current === before && !departing.current) {
            const limited = error instanceof ApiError && error.status === 429;
            setUnanswered((was) => ({ tries: (was?.tries ?? 0) + 1, limited, now: 'failed' }));
          }
          throw new SessionUnreachableError();
        }
        // Leaving: the session ended at the API on purpose — kept here until
        // the sign-out, which says why. A session opened meanwhile stays.
        if (leaving.current === null && opened.current === before && !departing.current) {
          // Whoever signs in next finds nothing read under this one.
          queryClient.clear();
          apply(null);
        }
        return null;
      })
      .finally(() => {
        clearTimeout(slow);
        inFlight.current = null;
      });
    return inFlight.current;
  }, [apply, accountGone, queryClient]);

  /** A renewal nobody waits for the token of: without an answer, the next one tries. */
  const attempt = useCallback(async (): Promise<void> => {
    await refresh().catch(() => undefined);
  }, [refresh]);

  /** A try asked for: at once, unless one has just been made — presses in a row make one. */
  const retrySession = useCallback((): Promise<void> => {
    askingAgain.current ??= (async () => {
      const wait = lastAsked.current + RETRY_GAP_MS - Date.now();
      if (wait > 0) {
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
      await attempt();
    })().finally(() => {
      askingAgain.current = null;
    });
    return askingAgain.current;
  }, [attempt]);

  // Rebuild the session on load, then keep it alive. The access token lasts five
  // minutes; renewing a minute early means a call is never made with a token
  // that expires mid-flight.
  useEffect(() => {
    setSessionRefresher(refresh);
    // Departing, it keeps waiting: the next page is on its way.
    void attempt().finally(() => !departing.current && setLoading(false));
    return () => setSessionRefresher(null);
  }, [refresh, attempt]);

  // Nobody on the page and no answer: asked again until there is one — the
  // page asked for then opens by itself.
  const silence = user === null ? (unanswered?.now ?? null) : null;
  useEffect(() => {
    // Never while a call is waited for: the wait counts from its end.
    if (silence !== 'failed' || !unanswered) {
      return;
    }
    const timer = setTimeout(() => void attempt(), retryWait(unanswered.tries, unanswered.limited));
    return () => clearTimeout(timer);
  }, [silence, unanswered, attempt]);
  const silent = silence !== null;
  useEffect(() => {
    // Silent, the waits above decide: no try beside them.
    if (silent) {
      return;
    }
    const timer = setInterval(() => void attempt(), 4 * 60 * 1000);
    return () => clearInterval(timer);
  }, [silent, attempt]);
  useEffect(() => {
    if (!silent) {
      return;
    }
    const again = () => void retrySession();
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [silent, retrySession]);

  // Another tab opened a session or ended it: said at once, rather than found
  // at the next renewal. Only a tab that held an account has something to leave.
  const tabs = useRef<AccountTabs | null>(null);
  useEffect(() => {
    const joined = joinTabs((account) => {
      if (held.current !== null && held.current !== account) {
        accountGone(account);
      }
    });
    tabs.current = joined;
    return () => {
      tabs.current = null;
      joined.close();
    };
  }, [accountGone]);

  // A page the browser kept whole and shows again (« back ») is the one of
  // then: its account, its figures. It starts again from the cookie.
  useEffect(() => {
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) {
        window.location.reload();
      }
    };
    window.addEventListener('pageshow', shown);
    return () => window.removeEventListener('pageshow', shown);
  }, []);

  /**
   * A session just opened: its access token is already here, in memory. The
   * first page is reached without a reload, so it is not renewed at once — one
   * call fewer when a session starts. `refresh()` re-renders the server's part
   * with the language cookie the sign-in may have set. Under another account
   * than the one this tab held, it is a full load: no work started under the
   * first goes on under the second.
   */
  const enter = useCallback(
    (session: SessionResponse) => {
      opened.current += 1;
      tabs.current?.tell(session.user.id);
      if (held.current !== null && held.current !== session.user.id) {
        startAgain('/');
        return;
      }
      // Nothing read under another session stays: the cache starts empty
      // before the new one is in place.
      queryClient.clear();
      apply(session);
      router.replace('/');
      router.refresh();
    },
    [apply, router, queryClient, startAgain],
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
      tabs.current?.tell(session.user.id);
      // A full load: nothing of the other company's data stays in memory, and
      // nothing more is asked from this page, under either account.
      startAgain('/');
    },
    [refresh, startAgain],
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
    // Starting again under another account: the cookie is that one's, not ours to end.
    if (departing.current) {
      return;
    }
    // What was under way for this session stops first.
    ending.current.abort();
    ending.current = new AbortController();
    // The refresh cookie names the session to end: nothing to renew first,
    // however long the tab slept.
    await authApi.signOut().catch(() => undefined);
    tabs.current?.tell(null);
    // The way out first, then the session forgotten: the guard of the page
    // must not send to /login without what the sign-in screen is to say.
    window.location.assign(options?.notice ? `/login?notice=${options.notice}` : '/login');
    queryClient.clear();
    apply(null);
  }, [apply, queryClient]);

  return (
    <SessionContext.Provider
      value={{ user, loading, silence, retrySession, signIn, enterDemo, acceptInvitation, acceptInvitationWithExistingAccount, switchAccount, signOut, sessionSignal, leave, stay }}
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
