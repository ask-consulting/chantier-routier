import { ApiError, isSessionAttempt } from '@chantia/shared';
import { getRandomBytesAsync } from 'expo-crypto';
import { AppState, type AppStateStatus } from 'react-native';
import * as SecureStore from 'expo-secure-store';

/**
 * The session on this device.
 *
 * - The refresh token — thirty days, single-use, rotated on every refresh —
 *   lives in the platform's secure store (Keychain, Keystore), readable only
 *   while the device is unlocked and never restored onto another device.
 *   Never AsyncStorage, never a file.
 * - The access token — a few minutes — lives in memory only: a killed app
 *   starts again from the refresh token.
 *
 * One renewal at a time: however many requests find the token stale or get a
 * 401 together, they all wait for the same promise.
 *
 * A renewal or a switch that got no answer is sent again as it was, with the
 * same attempt: drawn by the phone and written beside the token before the
 * request leaves, it goes in the write that keeps the next token.
 */

const REFRESH_KEY = 'chantia.session.refresh';
const STORE: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

/** Renewed before any request once it has less than this left. */
export const RENEW_BEFORE_MS = 60_000;
/** A switch is sent again only while its access token outlives the request. */
const SWITCH_NEEDS_MS = 30_000;
/**
 * Between two tries of a switch without an answer: longer each time, a minute
 * at most — several phones behind one address share what the API accepts.
 */
export const switchRetryDelay = (tries: number): number => Math.min(10_000 * 2 ** tries, 60_000);

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  /** Seconds the access token lasts. */
  expiresIn: number;
  /** Whose session it is: kept with the refresh token, in the same write. */
  accountId?: string;
}

/** What the secure store holds of the session. */
interface StoredSession {
  refreshToken: string;
  /** `null`: kept by a version that did not write it yet. */
  accountId: string | null;
  /** The renewal or the switch sent with this token, not answered yet. */
  attempt?: string;
  /** The account a switch was sent for; none, the attempt is a renewal's. */
  target?: string;
  /** The renewal under way took the place of a switch never answered: kept, the person is told it was not made. */
  undone?: boolean;
}

/**
 * One value for both: an app killed at any moment finds the account of the
 * token it holds, never the one before. A version before this one wrote the
 * token alone, read as such.
 */
const written = ({ refreshToken, accountId, attempt, target, undone }: StoredSession): string =>
  accountId || attempt ? JSON.stringify({ refreshToken, accountId, attempt, target, undone }) : refreshToken;
function readBack(raw: string): StoredSession {
  try {
    const { refreshToken, accountId, attempt, target, undone } = JSON.parse(raw) as Partial<StoredSession>;
    if (typeof refreshToken === 'string') {
      return {
        refreshToken,
        accountId: typeof accountId === 'string' ? accountId : null,
        ...(isSessionAttempt(attempt) && { attempt, target, undone }),
      };
    }
  } catch {
    // The token alone.
  }
  return { refreshToken: raw, accountId: null };
}

/** What the API answered as a refusal — never a timeout (408) nor a limit (429): those, as no answer at all, change nothing. */
export function isRefusal(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
}

/** Why the session ended: the person left, or the API would not renew it (expired, revoked, account disabled). */
export type SessionEnd = 'signed-out' | 'expired';

/** How the session reaches the API, given by the HTTP client: no request of its own here. */
export interface SessionTransport {
  /** The API's answer to a refresh: new tokens, or `'refused'` (401/403) — anything else throws. */
  refresh(refreshToken: string, attempt: string | null): Promise<SessionTokens | 'refused'>;
  /** Ends the session at the API, whichever of its tokens this one is: the refresh token is enough. */
  logout(refreshToken: string): Promise<void>;
}

let transport: SessionTransport | null = null;
let accessToken: string | null = null;
let expiresAt = 0;
let renewing: Promise<string | null> | null = null;
/**
 * Moves on every start and every end of a session. A renewal still in flight
 * when the person signs out — or switches to another account — finds it moved
 * and writes nothing: a late answer never reopens a session that was closed,
 * nor overwrites the one that replaced it.
 */
let generation = 0;
/**
 * Which account's session the access token is of: moves with it, in the same
 * instant, when another session opens or this one ends — never on a renewal,
 * which `generation` counts too. A request keeps the one it left under.
 */
let holder = 0;
export const sessionHolder = (): number => holder;
const endListeners = new Set<(reason: SessionEnd) => void>();

/** A switch without an answer: `waiting` while it is asked again, `settled` after; `undone` when the account stayed. */
export type SwitchNews = 'waiting' | 'settled' | 'undone';
const switchListeners = new Set<(news: SwitchNews) => void>();
const tellSwitch = (news: SwitchNews) => switchListeners.forEach((listener) => listener(news));
let switchWaiting = false;
let tryNow: (() => void) | null = null;
/** Stops a switch under way: the person signs out, or goes on in the same account without its answer. */
let stopSwitch: ((why: 'left' | 'carriedOn') => void) | null = null;
/** The token a request left with, its attempt refused by the secure store: sent again without one too. */
let sentBare: string | null = null;

export function configureSession(next: SessionTransport): void {
  transport = next;
}

/**
 * The stored session — or none when the secure store cannot read it
 * (an Android keystore invalidated by a new lock screen, say): then it is
 * over, and said so, whoever was reading — the person signs in again, what
 * they had not sent yet still there. Not in the background: a locked phone
 * cannot read it either, and it is still good. A refusal may say that after
 * the app is back: read once more before anything ends.
 */
async function storedSession(): Promise<StoredSession | null> {
  const reading = generation;
  for (let tries = 2; tries > 0; tries -= 1) {
    try {
      const raw = await SecureStore.getItemAsync(REFRESH_KEY, STORE);
      return raw ? readBack(raw) : null;
    } catch {
      // Ended or replaced while it was being read: the next one is not touched.
      if (inBackground() || generation !== reading) {
        return null;
      }
    }
  }
  // The store refusing that too, nothing more to do: the next sign-in writes over it.
  await endSession('expired').catch(() => undefined);
  return null;
}

async function storedRefreshToken(): Promise<string | null> {
  return (await storedSession())?.refreshToken ?? null;
}

/** Whose session this phone keeps; `null`: none, or kept before its account was. */
export async function storedAccount(): Promise<string | null> {
  return (await storedSession())?.accountId ?? null;
}

export function currentAccessToken(): string | null {
  return accessToken;
}

/**
 * Who clears what when the session ends — the query cache, the navigation.
 * Called on every end, signed out or refused alike. Returns the unsubscribe.
 */
export function onSessionEnded(listener: (reason: SessionEnd) => void): () => void {
  endListeners.add(listener);
  return () => endListeners.delete(listener);
}

/**
 * A session the API just opened (sign-in, accepted invitation, switch). The
 * refresh token is written first: should the secure store refuse it, nothing
 * is kept — a session that could not be renewed would only end later, and
 * worse.
 */
export function startSession(tokens: SessionTokens): Promise<void> {
  return keepSession(tokens, 'opened');
}

async function keepSession(tokens: SessionTokens, how: 'opened' | 'renewed'): Promise<void> {
  const mine = ++generation;
  const write = () => SecureStore.setItemAsync(REFRESH_KEY, written({ refreshToken: tokens.refreshToken, accountId: tokens.accountId ?? null }), STORE);
  const locked = inBackground();
  try {
    await write().catch(async (error: unknown) => {
      if (!locked && !inBackground()) {
        throw error;
      }
      // The phone locked meanwhile: written once the app is back.
      await inForeground();
      if (generation === mine) {
        await write();
      }
    });
  } catch (error) {
    // Another session since: it is not this one's to end.
    if (generation === mine) {
      await endSession('expired');
    }
    throw error;
  }
  if (generation !== mine) {
    // Ended, or replaced, while the token was being written: this session is
    // nobody's — and if its token is the one left in the store, it goes.
    if ((await storedRefreshToken()) === tokens.refreshToken) {
      await SecureStore.deleteItemAsync(REFRESH_KEY, STORE);
    }
    return;
  }
  accessToken = tokens.accessToken;
  if (how === 'opened') {
    holder += 1;
  }
  expiresAt = Date.now() + tokens.expiresIn * 1000;
}

/**
 * An attempt drawn for what is about to be sent, and written with its token
 * first. `null` when the secure store refuses it: sent without one, the
 * session stays as it was.
 */
async function noted(session: StoredSession): Promise<string | null> {
  const mine = generation;
  try {
    const attempt = [...(await getRandomBytesAsync(32))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    const raw = written({ ...session, attempt });
    await SecureStore.setItemAsync(REFRESH_KEY, raw, STORE);
    if (generation !== mine && (await SecureStore.getItemAsync(REFRESH_KEY, STORE)) === raw) {
      // Ended while it was being written: the token does not come back.
      await SecureStore.deleteItemAsync(REFRESH_KEY, STORE);
    }
    return attempt;
  } catch {
    sentBare = session.refreshToken;
    return null;
  }
}

/** Whether a request sent with this token may have been done, its answer lost. */
const unanswered = (session: StoredSession): boolean => session.attempt !== undefined || sentBare === session.refreshToken;

/**
 * Whether a session is still kept on this phone — renewed or not. After a
 * renewal that got no answer (offline), it still is: only a refusal of the
 * API takes it away.
 */
export async function hasStoredSession(): Promise<boolean> {
  return (await storedRefreshToken()) !== null;
}

/** At start-up: a stored refresh token, renewed; none, no session. */
export async function restoreSession(): Promise<boolean> {
  const stored = await storedRefreshToken();
  if (!stored) {
    return false;
  }
  return (await renewSession()) !== null;
}

/**
 * A new access token, from the stored refresh token — once, however many ask
 * at the same time. Refused by the API (expired, revoked, reused, account
 * disabled): the session ends here. No answer at all (offline, timeout): the
 * session stays, and the caller gets nothing this time.
 */
export function renewSession(): Promise<string | null> {
  renewing ??= renew().finally(() => {
    renewing = null;
  });
  return renewing;
}

async function renew(): Promise<string | null> {
  if (!transport) {
    throw new Error('configureSession was not called');
  }
  const started = generation;
  const stored = await storedSession();
  if (!stored) {
    // Out of reach, the phone locked; or over already, found unreadable.
    if (!inBackground() && generation === started) {
      await endSession('expired');
    }
    return null;
  }
  const { refreshToken, accountId, target } = stored;
  // A switch without an answer, and no access token to send it again: renewed
  // under an attempt of its own, which takes the place of the switch's and of
  // its account in one write. From then on the switch is never sent again.
  const undone = target !== undefined || stored.undone;
  let attempt: string | null = null;
  if (sentBare !== refreshToken) {
    attempt = stored.attempt && target === undefined ? stored.attempt : await noted({ refreshToken, accountId, undone });
  }
  if (generation !== started) {
    return null;
  }
  let answer: SessionTokens | 'refused';
  try {
    answer = await transport.refresh(refreshToken, attempt);
  } catch {
    // No answer: a network problem is not the end of a session.
    return null;
  }
  if (generation !== started) {
    // Signed out, or another session started, while this one was asked:
    // its answer belongs to nobody now.
    return null;
  }
  if (answer === 'refused') {
    await endSession('expired');
    return null;
  }
  try {
    // Rotated: the new token is stored before anything uses the new session.
    // The same account, said again or not.
    await keepSession({ ...answer, accountId: answer.accountId ?? accountId ?? undefined }, 'renewed');
  } catch {
    return null;
  }
  if (undone && accessToken && !switchWaiting) {
    tellSwitch('undone');
  }
  return accessToken;
}

/**
 * Another session in place of this one — the switch to another company's
 * account (#173 PR3): `open` gets the current refresh token, the API revokes
 * it and opens the new session. Kept in line with renewals both ways: one in
 * flight is waited for first, and any asked during the switch waits for it —
 * a renewal crossing it would present a token already replaced.
 *
 * Without an answer, the same switch is sent again until there is one, and
 * nothing else leaves meanwhile. Its access token about to run out, it cannot
 * be: the session is renewed instead — `false`, the account stayed. The person
 * may also go on without the answer: cancelled, the access token forgotten, the
 * phone is as after a restart, and that same renewal comes before any request.
 */
export async function replaceSession(
  target: string,
  open: (refreshToken: string, bearer: string, attempt: string | null, signal: AbortSignal) => Promise<SessionTokens>,
): Promise<boolean> {
  // Stopped, its request is cancelled and what it still waits for is nobody's.
  const sending = new AbortController();
  const stopped = new Error('The switch was stopped');
  let stop: 'left' | 'carriedOn' | null = null;
  let renewal: Promise<string | null> | null = null;
  const leaving = new Promise<never>((_resolve, reject) => {
    stopSwitch = (why) => {
      stop = why;
      sending.abort();
      reject(stopped);
    };
  });
  leaving.catch(() => undefined);
  // The bearer first, renewed if it is about to run out — before the place is
  // taken, or the switch would wait on itself.
  await freshAccessToken();
  while (renewing) {
    await renewing.catch(() => null);
  }
  if (stop) {
    throw stopped;
  }
  // The place taken at once — no wait between finding it free and taking it:
  // a renewal asked from here on waits for the switch.
  let release: (token: string | null) => void = () => undefined;
  const held = new Promise<string | null>((resolve) => (release = resolve));
  renewing = held;
  try {
    let stored = await storedSession();
    if (stored && unanswered(stored)) {
      // A renewal not answered yet goes first: one request at a time for a token.
      await Promise.race([renew(), leaving]);
      stored = await storedSession();
    }
    const bearer = accessToken;
    if (!stored || !bearer || unanswered(stored)) {
      throw new Error('No session to replace');
    }
    const { refreshToken, accountId } = stored;
    const opening = generation;
    const attempt = await noted({ refreshToken, accountId, target });
    if (stop || generation !== opening) {
      throw new Error('The session ended');
    }
    const mine = holder;
    const standing = generation;
    let renewInstead = false;
    for (let tries = 0; ; tries += 1) {
      renewInstead ||= tries > 0 && expiresAt - Date.now() < SWITCH_NEEDS_MS;
      if (renewInstead) {
        renewal = renew();
        if (await Promise.race([renewal, leaving])) {
          tellSwitch('undone');
          return false;
        }
        if (holder !== mine) {
          throw new Error('The session ended');
        }
      } else {
        const answer = await Promise.race([
          open(refreshToken, bearer, attempt, sending.signal).then((opened) => ({ opened }), (error: unknown) => ({ error })),
          leaving,
        ]);
        // Put away only where the secure store can be written; ended meanwhile, the answer is nobody's.
        await Promise.race([inForeground(), leaving]);
        if (generation !== standing) {
          throw new Error('The session ended');
        }
        if ('opened' in answer) {
          await startSession(answer.opened);
          return true;
        }
        if (isRefusal(answer.error)) {
          await refused(answer.error, { refreshToken, accountId });
          throw answer.error;
        }
      }
      switchWaiting = true;
      tellSwitch('waiting');
      renewal = null;
      await Promise.race([pause(tries).then(inForeground), leaving]);
    }
  } catch (error) {
    if (error === stopped && stop === 'carriedOn') {
      accessToken = null;
      return false;
    }
    throw error;
  } finally {
    stopSwitch = null;
    tryNow?.();
    tryNow = null;
    if (switchWaiting) {
      switchWaiting = false;
      tellSwitch('settled');
    }
    // What waited goes on with the session as it is now: the next one, or this
    // one as it was — or none, when it ended meanwhile.
    release(accessToken);
    if (renewing === held) {
      renewing = null;
      if (stop === 'carriedOn' && renewal) {
        // Already asked in place of the switch: that one is waited for, not a second.
        const asked = renewal.finally(() => {
          if (renewing === asked) {
            renewing = null;
          }
        });
        renewing = asked;
      }
    }
  }
}

/** A switch refused: its token already replaced (401), the session is over — else it stands, and stays as it was. */
async function refused(error: ApiError, session: StoredSession): Promise<void> {
  if (error.status === 401) {
    return endSession('expired');
  }
  if (switchWaiting) {
    tellSwitch('undone');
  }
  try {
    await SecureStore.setItemAsync(REFRESH_KEY, written(session), STORE);
  } catch {
    // Its attempt stays beside the token: the next renewal writes over it.
  }
}

/** The phone locked, the secure store may be out of reach: nothing is tried nor put away until the app is back. */
const inBackground = (): boolean => AppState.currentState === 'background';
function inForeground(): Promise<void> {
  if (!inBackground()) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'background') {
        subscription.remove();
        resolve();
      }
    });
  });
}

/** Until the next try: a moment, or the person asking for it now. */
function pause(tries: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, switchRetryDelay(tries));
    tryNow = () => {
      clearTimeout(timer);
      resolve();
    };
  });
}

/** The person asks again at once for the switch without an answer. */
export function retrySwitch(): void {
  tryNow?.();
}

/** The person goes on in the account they were in, as without network: the answer comes with the next renewal. */
export function carryOnWithoutAnswer(): void {
  stopSwitch?.('carriedOn');
}

/** What becomes of a switch without an answer. Returns the unsubscribe. */
export function onSwitchNews(listener: (news: SwitchNews) => void): () => void {
  switchListeners.add(listener);
  return () => switchListeners.delete(listener);
}

/**
 * The access token to send now: renewed first when it is gone or has less
 * than `RENEW_BEFORE_MS` left — back from the background, typically.
 */
export async function freshAccessToken(): Promise<string | null> {
  if (switchWaiting && renewing) {
    // Which account it would be under is not known yet.
    return renewing;
  }
  if (accessToken && expiresAt - Date.now() > RENEW_BEFORE_MS) {
    return accessToken;
  }
  if (!accessToken && !(await storedRefreshToken())) {
    return null;
  }
  return renewSession();
}

/** The person signs out: the API forgets the session, then the device does — even offline. */
export async function signOut(): Promise<void> {
  stopSwitch?.('left');
  // A renewal in flight first: nothing of it is written after the end.
  if (renewing) {
    await renewing.catch(() => null);
  }
  const stored = await storedRefreshToken();
  if (stored && transport) {
    try {
      // This token or one that took its place, here or in the other company:
      // the API ends the session either way. Nothing is sent again before.
      await transport.logout(stored);
    } catch {
      // Offline, or already revoked: the device forgets it all the same.
    }
  }
  await endSession('signed-out');
}

/** Everything of the session gone from the device: the secure store, the memory, and what listens (cache, navigation). */
async function endSession(reason: SessionEnd): Promise<void> {
  generation += 1;
  holder += 1;
  accessToken = null;
  expiresAt = 0;
  try {
    await SecureStore.deleteItemAsync(REFRESH_KEY, STORE);
  } finally {
    for (const listener of [...endListeners]) {
      listener(reason);
    }
  }
}

/**
 * Back in the foreground: the access token is renewed now if it ran out
 * while the app slept, by the same single promise as every request.
 * Returns the unsubscribe.
 */
export function renewOnForeground(): () => void {
  const subscription = AppState.addEventListener('change', (state: AppStateStatus) => {
    if (state === 'active') {
      void freshAccessToken();
    }
  });
  return () => subscription.remove();
}
