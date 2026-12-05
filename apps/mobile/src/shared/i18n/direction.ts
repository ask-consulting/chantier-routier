import { DevSettings, I18nManager } from 'react-native';
import * as Updates from 'expo-updates';

/**
 * The layout's direction follows the language: right to left for Arabic. React
 * Native applies a change of direction only on a fresh start, so the app
 * reloads — and only when the direction actually changes. The splash screen
 * stays up meanwhile (`useSplashUntilKnown`).
 *
 * In development `expo-updates` cannot reload: the dev menu's own reload does.
 * In a build without updates configured, the reload is refused: the direction,
 * stored by `forceRTL`, then applies at the next start.
 *
 * Returns whether a reload was asked: the app shows nothing more until it.
 */
export async function applyDirection(rightToLeft: boolean, dev: boolean = __DEV__): Promise<boolean> {
  if (I18nManager.isRTL === rightToLeft) {
    return false;
  }
  I18nManager.allowRTL(rightToLeft);
  I18nManager.forceRTL(rightToLeft);
  try {
    if (dev) {
      DevSettings.reload();
    } else {
      await Updates.reloadAsync();
    }
    return true;
  } catch {
    return false;
  }
}
