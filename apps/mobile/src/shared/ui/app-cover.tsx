import { useSyncExternalStore } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';

const follow = (changed: () => void) => {
  const listener = AppState.addEventListener('change', changed);
  return () => listener.remove();
};
/** Read from the phone each time, never counted from the events: one missed cannot leave the cover on. */
const left = () => AppState.currentState === 'inactive' || AppState.currentState === 'background';

/**
 * iOS: a plain sheet over the whole app from the moment it is left, so that the
 * list of recent apps shows no screen of it (docs/20 §4). On the window itself:
 * above the « + » sheet and the windows opened over a screen too. What is under
 * stays mounted — nothing typed is lost — and it goes as soon as the app is back.
 *
 * Android does it in the system, from version 13 (`plugins/with-recents-cover`).
 */
export function AppCover({ color }: { color: string }) {
  const covered = useSyncExternalStore(follow, left) && Platform.OS === 'ios';
  return covered ? (
    <FullWindowOverlay unstable_accessibilityContainerViewIsModal={false}>
      <View testID="app-cover" style={[StyleSheet.absoluteFill, { backgroundColor: color }]} />
    </FullWindowOverlay>
  ) : null;
}
