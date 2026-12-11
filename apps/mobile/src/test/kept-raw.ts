import AsyncStorage from '@react-native-async-storage/async-storage';
import { keyOf } from '@/shared/offline/device-store';

/**
 * Written as `keep` would, under a name `keep` refuses: what an older version,
 * or a bug, could have left on the phone — for a test that it is never read
 * back nor purged by mistake.
 */
export async function keptRaw(accountId: string, name: string, value: unknown, now: number = Date.now()): Promise<void> {
  await AsyncStorage.setItem(keyOf(accountId, name), JSON.stringify({ savedAt: now, value }));
}
