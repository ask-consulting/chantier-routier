import * as SecureStore from 'expo-secure-store';
import { DevSettings, I18nManager } from 'react-native';
import * as Updates from 'expo-updates';

/**
 * The layout's direction follows the language: right to left for Arabic. React
 * Native applies a change of direction only on a fresh start, so the app
 * reloads — only when the direction actually changes, and **once**: a marker
 * names the direction a reload was asked for. Should it still not apply on
 * the next start (an engine without RTL, Expo Go), the app starts all the
 * same, the wrong way round, and says to restart it — never a reload at
 * every start, under the splash screen.
 *
 * In development `expo-updates` cannot reload: the dev menu's own reload does.
 * In a build without updates configured, the reload is refused: the direction,
 * stored by `forceRTL`, then applies at the next start.
 */
const MARKER = 'chantia.direction.reloadedFor';

export type Direction = 'fits' | 'reloading' | 'restartNeeded';

export async function applyDirection(rightToLeft: boolean, dev: boolean = __DEV__): Promise<Direction> {
  const wanted = rightToLeft ? 'rtl' : 'ltr';
  if (I18nManager.isRTL === rightToLeft) {
    await forget();
    return 'fits';
  }
  // Already reloaded for this direction, and it did not take: no second try.
  if ((await read()) === wanted) {
    return 'restartNeeded';
  }
  I18nManager.allowRTL(rightToLeft);
  I18nManager.forceRTL(rightToLeft);
  try {
    await SecureStore.setItemAsync(MARKER, wanted);
    if (dev) {
      DevSettings.reload();
    } else {
      await Updates.reloadAsync();
    }
    return 'reloading';
  } catch {
    // Refused (no updates configured): it applies at the next start.
    return 'restartNeeded';
  }
}

async function read(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(MARKER);
  } catch {
    return null;
  }
}

async function forget(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(MARKER);
  } catch {
    // Nothing kept.
  }
}
