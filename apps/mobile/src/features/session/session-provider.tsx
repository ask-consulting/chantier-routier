import { ApiError } from '@chantia/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { NetworkError } from '@/shared/api/http-client';
import { hasStoredSession, onSessionEnded, onSwitchNews, renewOnForeground, restoreSession, signOut as endHere, sessionHolder, storedAccount, type SessionEnd } from '@/shared/api/session';
import { fetchMe, openDemo, signIn as signInWith, switchAccount as switchTo } from './api';
import { forgetUser, knownUser, rememberUser, type KnownUser } from './known-user';
import { holdAccount } from '@/shared/offline/device-store';

export type SessionStatus = 'loading' | 'signed-out' | 'signed-in';
/** What the sign-in screen says after a sign-out the app made: a closed list. */
export type SignOutNotice = 'passwordChanged' | 'passwordUnsure';

interface SessionValue {
  status: SessionStatus;
  /** Who is signed in — the last known when the phone started offline, until the API answers again. */
  user: KnownUser | null;
  /** Why the last session ended, when it was not the person's choice — said once on the sign-in screen. */
  ended: SessionEnd | null;
  /** Said on the sign-in screen after a sign-out that follows work at the API (a new password). */
  notice: SignOutNotice | null;
  signIn(email: string, password: string): Promise<void>;
  openDemo(): Promise<void>;
  signOut(): Promise<void>;
  /** Moves the session to another of the person's accounts: another company, a clean slate. */
  switchAccount(accountId: string): Promise<boolean>;
  /**
   * Changes with every account the app shows — signed in, switched, signed
   * out: the navigation is keyed on it, so no screen of one company stays in
   * the history of another.
   */
  accountKey: number;
  /** The session an accepted invitation opened (PR4): the person is signed in. */
  acceptedInvitation(user: KnownUser): Promise<void>;
  /** A switch under way: signing out waits for it to finish. */
  switching: boolean;
  /** A switch the API has not answered yet: nothing can be entered, the account is not known. */
  switchWaiting: boolean;
  /** The switch was not made, the account is the same: said until read. */
  switchUndone: boolean;
  switchUndoneRead(): void;
  /** The account as the API answered a change of it (the language): shown, and kept for an offline start. */
  meChanged(me: KnownUser): Promise<void>;
  /**
   * Work that ends every session at the API (a new password), then the
   * sign-out here: left first, as any sign-out — so a request refused
   * meanwhile ends it as the person's choice. Refused outright, the account
   * stays and the error is thrown; no answer, it may have been done: signed
   * out all the same.
   */
  signOutAfter(work: () => Promise<void>, notices?: { done: SignOutNotice; unsure: SignOutNotice }): Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

/**
 * Who is signed in on this phone.
 *
 * - At start-up, the stored session is restored. Offline — a worksite often
 *   is — it stays: the person keeps working under the last known name, and
 *   « who am I » is asked again on the way back to the foreground. Only a
 *   refusal of the API ends it.
 * - Whenever the session ends — signed out, expired, revoked, the account
 *   disabled — everything of it goes, once: the person is back on the sign-in
 *   screen, and the screens behind it leave with the navigation's protected
 *   group. A sign-out the person chose is said as such, never as « expired ».
 */
export function SessionProvider({
  children,
  onEnded,
  onSwitched,
  onLeaving,
  onStayed,
}: {
  children: ReactNode;
  /**
   * First of all, before anything is asked of the API, when the person leaves
   * the account — moving to another company, signing out: what must not
   * carry on under the next one stops here.
   */
  onLeaving?: (what: 'switch' | 'sign-out') => void;
  /** A move that did not happen: the account stays, and what `onLeaving` stopped may go on. */
  onStayed?: () => void;
  /** Once per session end: what clears the cache. */
  onEnded?: (reason: SessionEnd, accountId: string | null) => void;
  /** After a switch to another account: what clears the cache. */
  onSwitched?: (previousAccountId: string | null) => void;
}) {
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [user, setUser] = useState<KnownUser | null>(null);
  const [ended, setEnded] = useState<SessionEnd | null>(null);
  const [notice, setNotice] = useState<SignOutNotice | null>(null);
  const [accountKey, setAccountKey] = useState(0);
  const [switching, setSwitching] = useState(false);
  const [switchWaiting, setSwitchWaiting] = useState(false);
  const [switchUndone, setSwitchUndone] = useState(false);
  // The same, read at once: a call in the same frame finds it before any render.
  const inSwitch = useRef(false);
  // Set when the session ends, cleared when a new one opens.
  const over = useRef(false);
  // The account shown, kept for what follows its end: what the phone kept for it goes with it.
  const signedIn = useRef<string | null>(null);
  useEffect(() => {
    if (user) {
      signedIn.current = user.id;
    }
  }, [user]);
  // Set while the person signs out: whatever ends the session then, it was their choice.
  const leaving = useRef(false);

  /** Who is signed in, asked of the API; no answer, the last known stays. */
  const refreshMe = useCallback(async () => {
    const asked = sessionHolder();
    try {
      const me = await fetchMe();
      // Answered once the account was left, or while it is being left: it says nothing of the one that follows.
      if (asked !== sessionHolder() || inSwitch.current || leaving.current) {
        return;
      }
      holdAccount(me.id);
      setUser(me);
      await rememberUser(me);
    } catch (error) {
      // A refusal ends the session through the client already; anything else
      // (offline, a timeout) keeps the last known name.
      if (error instanceof ApiError && error.status === 401) {
        return;
      }
    }
  }, []);

  useEffect(() => {
    // One end per session, whatever is told: a session refused by the API and
    // then signed out is told twice — what clears the cache and the screens
    // runs once.
    const stopEnded = onSessionEnded((told) => {
      if (over.current) {
        return;
      }
      over.current = true;
      holdAccount(null);
      const reason: SessionEnd = leaving.current ? 'signed-out' : told;
      setUser(null);
      setStatus('signed-out');
      setAccountKey((key) => key + 1);
      setSwitchUndone(false);
      setEnded(reason === 'expired' ? reason : null);
      void forgetUser();
      onEnded?.(reason, signedIn.current);
      signedIn.current = null;
    });
    const stopSwitchNews = onSwitchNews((news) => {
      if (news === 'undone') {
        setSwitchUndone(true);
      } else {
        setSwitchWaiting(news === 'waiting');
      }
    });
    const stopForeground = renewOnForeground();
    let live = true;
    void (async () => {
      const restored = await restoreSession().catch(() => false);
      // Not renewed, but still kept: no answer from the API, not a refusal.
      const offline = !restored && (await hasStoredSession());
      if (!live) {
        return;
      }
      if (!restored && !offline) {
        setStatus('signed-out');
        return;
      }
      const account = await storedAccount();
      const last = await knownUser();
      // Over meanwhile — found unreadable by that last reading: signed out already, and it stays so.
      if (over.current) {
        return;
      }
      // The app killed in the middle of a switch: the session is already the next account's, the name still
      // the one before. Nothing of that one is opened — who it is comes from the API.
      const known = account !== null && last?.id !== account ? null : last;
      // Held at once, never an effect later (see `opened`).
      holdAccount(known?.id ?? null);
      setUser(known);
      setStatus('signed-in');
      if (restored) {
        await refreshMe();
      }
    })();
    // Back in the foreground: who am I, again — the name may have changed,
    // or the phone may have been offline at start-up.
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !over.current) {
        void hasStoredSession().then(async (kept) => {
          if (kept) {
            await refreshMe();
          }
        });
      }
    });
    return () => {
      live = false;
      stopEnded();
      stopSwitchNews();
      stopForeground();
      appState.remove();
    };
  }, [onEnded, refreshMe]);

  const opened = useCallback(async (me: KnownUser) => {
    // At once, not a render later: an answer of the new tokens finds the new account.
    holdAccount(me.id);
    over.current = false;
    leaving.current = false;
    setEnded(null);
    setNotice(null);
    setSwitchUndone(false);
    setUser(me);
    setStatus('signed-in');
    setAccountKey((key) => key + 1);
    await rememberUser(me);
  }, []);

  const signIn = useCallback(
    async (email: string, password: string) => {
      holdAccount(null);
      return opened(await signInWith(email, password));
    },
    [opened],
  );
  const demo = useCallback(async () => opened(await openDemo()), [opened]);
  const switchAccount = useCallback(
    async (accountId: string) => {
      // Leaving already — a password being changed ends every session of the person: no company to go to.
      // Said as « not switched », so that whoever asked stops waiting.
      if (leaving.current) {
        return false;
      }
      onLeaving?.('switch');
      // No account held while the tokens change: an answer of either is kept for neither.
      holdAccount(null);
      inSwitch.current = true;
      setSwitching(true);
      // Still the same account — unless the session ended meanwhile, or is being left.
      const stayed = () => {
        if (!over.current && !leaving.current) {
          holdAccount(signedIn.current);
          onStayed?.();
        }
        inSwitch.current = false;
        setSwitching(false);
      };
      let me: KnownUser | null;
      try {
        me = await switchTo(accountId);
      } catch (error) {
        stayed();
        throw error;
      }
      if (me === null) {
        stayed();
        return false;
      }
      try {
        // Nothing of the company left behind: the cache, the name kept for
        // offline starts, then the screens.
        onSwitched?.(signedIn.current);
        // Not waited for: the screens change in the same instant, and the new name is kept after it.
        void forgetUser();
        await opened(me);
        return true;
      } finally {
        inSwitch.current = false;
        setSwitching(false);
      }
    },
    [opened, onSwitched, onLeaving, onStayed],
  );
  const signOut = useCallback(async () => {
    onLeaving?.('sign-out');
    leaving.current = true;
    holdAccount(null);
    await endHere();
  }, [onLeaving]);

  // One at a time: a second call while one runs gets the same outcome, never a second request.
  const outAfter = useRef<Promise<void> | null>(null);
  const signOutAfter = useCallback(
    (work: () => Promise<void>, notices?: { done: SignOutNotice; unsure: SignOutNotice }) => {
      if (outAfter.current) {
        return outAfter.current;
      }
      // Switching: the answer would come under the next account — with a password typed for this one.
      if (inSwitch.current) {
        return Promise.reject(new Error('Switching account'));
      }
      const run = async () => {
        onLeaving?.('sign-out');
        leaving.current = true;
        const who = signedIn.current;
        try {
          await work();
          setNotice(notices?.done ?? null);
        } catch (error) {
          // Refused outright, and still this account's session: it stays. A 401 is not a refusal:
          // the session is over at the API — ended here too.
          const sessionOver = error instanceof ApiError && error.status === 401;
          if (!(error instanceof NetworkError) && !sessionOver && !over.current && signedIn.current === who) {
            leaving.current = false;
            onStayed?.();
            throw error;
          }
          // No answer: it may have been done — signed out all the same, and told to try the new one first.
          setNotice(error instanceof NetworkError ? (notices?.unsure ?? null) : null);
        }
        await endHere();
      };
      const running = run().finally(() => {
        outAfter.current = null;
      });
      outAfter.current = running;
      return running;
    },
    [onLeaving, onStayed],
  );

  const meChanged = useCallback(async (me: KnownUser) => {
    // Ended meanwhile, or another account since — a switch: nothing of this one comes back.
    if (over.current || me.id !== signedIn.current) {
      return;
    }
    // Shown first: a switch while it is being written must not be undone by it.
    setUser(me);
    await rememberUser(me);
  }, []);

  const value = useMemo<SessionValue>(
    () => ({ status, user, ended, notice, signIn, openDemo: demo, signOut, switchAccount, accountKey, switching, switchWaiting, switchUndone, switchUndoneRead: () => setSwitchUndone(false), acceptedInvitation: opened, meChanged, signOutAfter }),
    [status, user, ended, notice, signIn, demo, signOut, switchAccount, accountKey, switching, switchWaiting, switchUndone, opened, meChanged, signOutAfter],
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
