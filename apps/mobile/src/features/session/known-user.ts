import type { IUser } from '@chantia/shared';
import * as SecureStore from 'expo-secure-store';

/**
 * The last « who am I » the API gave, kept for a phone that starts offline —
 * a worksite often is. Only what the screens show of the person: no token,
 * no right. In the secure store all the same, and gone with the session.
 */
export type KnownUser = Pick<IUser, 'id' | 'firstName' | 'lastName' | 'email'> & Partial<Pick<IUser, 'locale'>>;

const KEY = 'chantia.session.me';
const STORE: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

/** One at a time, in the order asked: a name forgotten just before never takes away the one kept after it. */
let last: Promise<void> = Promise.resolve();
function inTurn(work: () => Promise<void>): Promise<void> {
  last = last.then(work);
  return last;
}

export async function rememberUser(user: KnownUser): Promise<void> {
  const { id, firstName, lastName, email, locale } = user;
  return inTurn(async () => {
    try {
      // The language too: a phone that starts offline speaks the account's.
      await SecureStore.setItemAsync(KEY, JSON.stringify({ id, firstName, lastName, email, locale }), STORE);
    } catch {
      // Not kept: offline, the next start shows no name — nothing worse.
    }
  });
}

export async function knownUser(): Promise<KnownUser | null> {
  try {
    const raw = await SecureStore.getItemAsync(KEY, STORE);
    return raw ? (JSON.parse(raw) as KnownUser) : null;
  } catch {
    return null;
  }
}

export function forgetUser(): Promise<void> {
  return inTurn(async () => {
    try {
      await SecureStore.deleteItemAsync(KEY, STORE);
    } catch {
      // Nothing more to do.
    }
  });
}
