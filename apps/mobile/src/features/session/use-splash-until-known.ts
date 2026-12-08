import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import type { SessionStatus } from './session-provider';

/**
 * The splash screen stays until the stored session is known — no blank
 * frame, and no sign-in screen flashing before a session that is in fact
 * restored. Kept from the start by `preventAutoHideAsync` in the root layout.
 */
export function useSplashUntilKnown(status: SessionStatus, ready = true): void {
  useEffect(() => {
    // Known, and laid out in the language's direction: a reload to turn the
    // layout around happens under the splash screen, never in sight.
    if (status !== 'loading' && ready) {
      void SplashScreen.hideAsync();
    }
  }, [status, ready]);
}
