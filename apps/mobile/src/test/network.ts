import type { NetInfoState } from '@react-native-community/netinfo';
import { onlineManager } from '@tanstack/react-query';

type Listener = (state: Pick<NetInfoState, 'isConnected' | 'isInternetReachable'>) => void;

/**
 * The phone's network in the tests: online by default; `goOffline()` and
 * `goOnline()` change it as NetInfo would tell the app.
 */
const listeners = new Set<Listener>();
let connected = true;

const state = () => ({ isConnected: connected, isInternetReachable: connected });

export const netInfo = {
  __esModule: true,
  default: {
    addEventListener(listener: Listener) {
      listeners.add(listener);
      listener(state());
      return () => listeners.delete(listener);
    },
    fetch: async () => state(),
  },
};

function set(online: boolean) {
  connected = online;
  listeners.forEach((listener) => listener(state()));
  onlineManager.setOnline(online);
}

export const goOffline = () => set(false);
export const goOnline = () => set(true);
