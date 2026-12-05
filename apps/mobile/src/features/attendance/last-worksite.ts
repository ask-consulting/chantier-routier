import * as SecureStore from 'expo-secure-store';

/**
 * The worksite last chosen for the roll call, kept on the phone with the
 * account it was chosen by: another account never gets it. Checked against
 * the person's worksites each time; one they are no longer on is forgotten.
 * Gone when the person signs out or switches company.
 */
const KEY = 'chantia.attendance.worksite';
const STORE: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

interface Kept {
  accountId: string;
  worksiteId: string;
}

export async function lastWorksite(accountId: string): Promise<string | null> {
  try {
    const raw = await SecureStore.getItemAsync(KEY, STORE);
    const kept = raw ? (JSON.parse(raw) as Partial<Kept>) : null;
    return kept?.accountId === accountId && typeof kept.worksiteId === 'string' ? kept.worksiteId : null;
  } catch {
    return null;
  }
}

export async function rememberWorksite(accountId: string, worksiteId: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(KEY, JSON.stringify({ accountId, worksiteId } satisfies Kept), STORE);
  } catch {
    // Not kept: the next time, the person chooses again.
  }
}

export async function forgetWorksite(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(KEY, STORE);
  } catch {
    // Nothing kept, or nothing to do.
  }
}
