import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { focusManager, onlineManager } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

/** Connected, and not known to be cut from the internet — a captive portal is offline. */
export const isOnline = (state: Pick<NetInfoState, 'isConnected' | 'isInternetReachable'>): boolean =>
  state.isConnected === true && state.isInternetReachable !== false;

/**
 * The cache follows the phone: queries paused offline start again when the
 * network comes back, and are read again when the app comes back to the
 * foreground. Called once, at start-up.
 */
export function followTheNetwork(): () => void {
  onlineManager.setEventListener((setOnline) => NetInfo.addEventListener((state) => setOnline(isOnline(state))));
  const focus = AppState.addEventListener('change', (status) => focusManager.setFocused(status === 'active'));
  return () => focus.remove();
}

/** Whether the phone has network now — what the screen says, and what it lets one do. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    (listener) => onlineManager.subscribe(listener),
    () => onlineManager.isOnline(),
  );
}
