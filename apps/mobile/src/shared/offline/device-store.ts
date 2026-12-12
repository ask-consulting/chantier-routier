import AsyncStorage from '@react-native-async-storage/async-storage';
import { isKnownName, QUEUES } from './shelf-names';

/**
 * What the phone keeps for an account so that it works without network.
 *
 * - Plain storage (not encrypted), so the least that can do the job: the
 *   callers store names and states, never an amount nor a wage. One phone
 *   number kind only: the client's contacts, to call from a site without
 *   network (tech lead, #663), purged with `client:read`.
 * - Every key carries the account's id: another account on the same phone
 *   never reads it.
 * - Kept seven days at most: older is thrown away at start-up and on read.
 * - Out of the phone's backups: `allowBackup` is off on Android, and iOS keeps
 *   this storage out of iCloud (`RCTAsyncStorageExcludeFromBackup`).
 * - Gone when the person signs out or moves to another company.
 */
const ROOT = 'chantia.device.';
export const MAX_AGE_MS = 7 * 24 * 3600 * 1000;

interface Stored<T> {
  savedAt: number;
  value: T;
}

const prefixOf = (accountId: string) => `${ROOT}${accountId}.`;

/**
 * What a caller does with a value of its own just before it goes for age —
 * the receptions not sent, so the person is told. Registered by name.
 */
type OnExpiry = (accountId: string, value: unknown) => Promise<void>;
const expiries = new Map<string, OnExpiry>();
export function whenExpired(name: string, handler: OnExpiry): void {
  expiries.set(name, handler);
}

async function expiring(key: string, value: unknown): Promise<void> {
  const rest = key.slice(ROOT.length);
  const dot = rest.indexOf('.');
  const handler = key.startsWith(ROOT) && dot > 0 ? expiries.get(rest.slice(dot + 1)) : undefined;
  if (handler) {
    try {
      await handler(rest.slice(0, dot), value);
    } catch {
      // Gone all the same.
    }
  }
}

/**
 * Accounts whose data was just wiped: a write still in flight for one of
 * them (a send answered after the sign-out) must not bring it back. Open
 * again when the account signs in.
 */
const closed = new Set<string>();

export function reopen(accountId: string): void {
  closed.delete(accountId);
}

/** Whether the account's data was just wiped, and nothing is to be written for it. */
export function isClosed(accountId: string): boolean {
  return closed.has(accountId);
}
/** The storage key of a name kept for an account — exported for `test/kept-raw` only, so both write the same key. */
export const keyOf = (accountId: string, name: string) => `${prefixOf(accountId)}${name}`;

/**
 * Whether a date kept on the phone is a real one, and recent. A date to come
 * is recent: the phone's clock was set back since — a network or hand
 * correction — and what was kept before is not thrown away for it.
 */
export function withinAge(at: unknown, now: number): boolean {
  return typeof at === 'number' && Number.isFinite(at) && now - at <= MAX_AGE_MS;
}

/** What became of a write: on the phone; not written, the account having been left; or refused by the phone. */
export type Kept = 'kept' | 'closed' | 'failed';

/** The last write asked of each key: one that failed late undoes nothing written since. */
const lastWrite = new Map<string, symbol>();

/**
 * Writes a value whole, over the one before. An empty list the phone refuses
 * — a queue all sent — has its key removed instead: what was kept before would
 * stay, and be read again at the next start.
 */
export async function keep<T>(accountId: string, name: string, value: T, now: number = Date.now()): Promise<Kept> {
  // A shelf no purge knows of: said at once in development and in the tests, never in a release.
  if (__DEV__ && !isKnownName(name)) {
    throw new Error(`Kept under a name no purge knows of: ${name} — add it to shared/offline/shelf-names.ts`);
  }
  if (closed.has(accountId)) {
    return 'closed';
  }
  const key = keyOf(accountId, name);
  const mine = Symbol(key);
  lastWrite.set(key, mine);
  try {
    await AsyncStorage.setItem(key, JSON.stringify({ savedAt: now, value } satisfies Stored<T>));
    return 'kept';
  } catch {
    // What was read: offline, the screen has nothing to show. What was entered: its queue says so (`not-kept.ts`).
    if (Array.isArray(value) && value.length === 0 && lastWrite.get(key) === mine) {
      await forget(accountId, name);
    }
    return 'failed';
  }
}

/** What was kept for the account under that name, with when — nothing past seven days. */
export async function read<T>(accountId: string, name: string, now: number = Date.now()): Promise<Stored<T> | null> {
  try {
    const raw = await AsyncStorage.getItem(keyOf(accountId, name));
    if (!raw) {
      return null;
    }
    const stored = JSON.parse(raw) as Stored<T>;
    if (!withinAge(stored.savedAt, now)) {
      await expiring(keyOf(accountId, name), stored.value);
      await AsyncStorage.removeItem(keyOf(accountId, name));
      return null;
    }
    return stored;
  } catch {
    return null;
  }
}

export async function forget(accountId: string, name: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(keyOf(accountId, name));
  } catch {
    // Nothing to do.
  }
}

/** The names kept for the account that start with `prefix` — a shelf per worksite, say. */
export async function keptNames(accountId: string, prefix: string): Promise<string[]> {
  try {
    const start = keyOf(accountId, prefix);
    return (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(start)).map((key) => key.slice(prefixOf(accountId).length));
  } catch {
    return [];
  }
}

/** The account the session holds now — set by the session, `null` signed out. */
let current: string | null = null;
export const holdAccount = (accountId: string | null) => {
  current = accountId;
};
export const heldAccount = () => current;

/** Everything kept for the account. */
export async function forgetAccount(accountId: string): Promise<void> {
  closed.add(accountId);
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(prefixOf(accountId)));
    await AsyncStorage.multiRemove(keys);
  } catch {
    // Nothing to do.
  }
}

/**
 * Whether entries not sent yet are kept on the phone, whoever's: asked signed
 * out, when no queue is open — after a restart too. Those of an account just
 * left are on their way out: not counted. Nothing of them is read out.
 */
export async function keepsUnsent(now: number = Date.now()): Promise<boolean> {
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((key) => {
      const rest = key.startsWith(ROOT) ? key.slice(ROOT.length) : '';
      const dot = rest.indexOf('.');
      return dot > 0 && QUEUES.includes(rest.slice(dot + 1)) && !closed.has(rest.slice(0, dot));
    });
    return (await AsyncStorage.multiGet(keys)).some(([, raw]) => {
      try {
        const stored = raw ? (JSON.parse(raw) as Partial<Stored<unknown>>) : null;
        return withinAge(stored?.savedAt, now) && Array.isArray(stored?.value) && stored.value.length > 0;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

/** At start-up: whatever was kept more than seven days ago, for any account, goes. */
export async function forgetExpired(now: number = Date.now()): Promise<void> {
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(ROOT));
    const old: string[] = [];
    for (const [key, raw] of await AsyncStorage.multiGet(keys)) {
      try {
        const stored = raw ? (JSON.parse(raw) as Partial<Stored<unknown>>) : null;
        if (!stored || !withinAge(stored.savedAt, now)) {
          await expiring(key, stored?.value);
          old.push(key);
        }
      } catch {
        old.push(key);
      }
    }
    await AsyncStorage.multiRemove(old);
  } catch {
    // Nothing to do.
  }
}
