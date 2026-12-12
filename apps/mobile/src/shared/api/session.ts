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
 */

const REFRESH_KEY = 'chantia.session.refresh';
const STORE: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

/** Renewed before any request once it has less than this left. */
export const RENEW_BEFORE_MS = 60_000;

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
}

/**
 * One value for both: an app killed at any moment finds the account of the
 * token it holds, never the one before. A version before this one wrote the
 * token alone, read as such.
 */
const written = ({ refreshToken, accountId }: SessionTokens): string => (accountId ? JSON.stringify({ refreshToken, accountId }) : refreshToken);
function readBack(raw: string): StoredSession {
  try {
    const { refreshToken, accountId } = JSON.parse(raw) as Partial<StoredSession>;
    if (typeof refreshToken === 'string' && typeof accountId === 'string') {
      return { refreshToken, accountId };
    }
  } catch {
    // The token alone.
  }
  return { refreshToken: raw, accountId: null };
}

/** Why the session ended: the person left, or the API would not renew it (expired, revoked, account disabled). */
export type SessionEnd = 'signed-out' | 'expired';

/** How the session reaches the API, given by the HTTP client: no request of its own here. */
export interface SessionTransport {
  /** The API's answer to a refresh: new tokens, or `'refused'` (401/403) — anything else throws. */
  refresh(refreshToken: string): Promise<SessionTokens | 'refused'>;
  /** Revokes the session at the API: the refresh token, with the access token it needs as a bearer. */
  logout(refreshToken: string, accessToken: string): Promise<void>;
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

export function configureSession(next: SessionTransport): void {
  transport = next;
}

/**
 * The stored session — or none when the secure store cannot read it
 * (an Android keystore invalidated by a new lock screen, say): then it is
 * dropped, and the person signs in again rather than the app failing.
 */
async function storedSession(): Promise<StoredSession | null> {
  try {
    const raw = await SecureStore.getItemAsync(REFRESH_KEY, STORE);
    return raw ? readBack(raw) : null;
  } catch {
    try {
      await SecureStore.deleteItemAsync(REFRESH_KEY, STORE);
    } catch {
      // Nothing more to do: the next sign-in writes over it.
    }
    return null;
  }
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
  try {
    await SecureStore.setItemAsync(REFRESH_KEY, written(tokens), STORE);
  } catch (error) {
    await endSession('expired');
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
    await endSession('expired');
    return null;
  }
  let answer: SessionTokens | 'refused';
  try {
    answer = await transport.refresh(stored.refreshToken);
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
    await keepSession({ ...answer, accountId: answer.accountId ?? stored.accountId ?? undefined }, 'renewed');
  } catch {
    return null;
  }
  return accessToken;
}

/**
 * Another session in place of this one — the switch to another company's
 * account (#173 PR3): `open` gets the current refresh token, the API revokes
 * it and opens the new session. Kept in line with renewals both ways: one in
 * flight is waited for first, and any asked during the switch waits for it —
 * a renewal crossing it would present a revoked token, which the API reads as
 * a stolen one and answers by closing every session of the person.
 */
export async function replaceSession(open: (refreshToken: string, bearer: string) => Promise<SessionTokens>): Promise<void> {
  // The bearer first, renewed if it is about to run out — before the place is
  // taken, or the switch would wait on itself.
  await freshAccessToken();
  while (renewing) {
    await renewing.catch(() => null);
  }
  // The place taken at once — no wait between finding it free and taking it:
  // a renewal asked from here on waits for the switch.
  let release: (token: string | null) => void = () => undefined;
  const held = new Promise<string | null>((resolve) => (release = resolve));
  renewing = held;
  const previous = accessToken;
  const mine = generation;
  try {
    const stored = await storedRefreshToken();
    if (!stored || !previous) {
      throw new Error('No session to replace');
    }
    await startSession(await open(stored, previous));
    release(accessToken);
  } catch (error) {
    // Failed: what waited goes on with the session as it was, never without a
    // bearer — unless the session itself ended meanwhile (the secure store
    // refused the new token): then nothing goes on with the old one.
    release(generation === mine ? previous : null);
    throw error;
  } finally {
    if (renewing === held) {
      renewing = null;
    }
  }
}

/**
 * The access token to send now: renewed first when it is gone or has less
 * than `RENEW_BEFORE_MS` left — back from the background, typically.
 */
export async function freshAccessToken(): Promise<string | null> {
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
  // A renewal in flight first: the token it brings is the one to revoke —
  // revoking the one before would leave the new one alive at the API.
  if (renewing) {
    await renewing.catch(() => null);
  }
  const stored = await storedRefreshToken();
  if (stored && transport) {
    try {
      // The API revokes a session for whoever holds it: the bearer goes with
      // the refresh token — renewed first if it ran out.
      const bearer = await freshAccessToken();
      if (bearer) {
        await transport.logout((await storedRefreshToken()) ?? stored, bearer);
      }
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
