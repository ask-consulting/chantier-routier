import { useEffect, useSyncExternalStore } from 'react';
import { files } from './file-system';

/**
 * What every screen test stubs: navigation, and the phone's camera.
 *
 * `router` is the one object screens navigate with; recording its calls is how
 * a test checks that « Commenter » goes to the conversation. The picker is
 * replaced so a test decides what the « camera » returns.
 */
export const router = { push: jest.fn(), back: jest.fn(), setParams: jest.fn() };

export const picked: { photos: { uri: string; name: string; width?: number; height?: number }[] } = { photos: [] };

/** The image manipulator: what it was asked, and a re-encoded copy beside the original — a file on the « phone ». */
export const manipulator = {
  manipulateAsync: jest.fn(async (uri: string) => {
    files.set(`${uri}.jpeg`, { modificationTime: Date.now() });
    return { uri: `${uri}.jpeg`, width: 0, height: 0 };
  }),
};

/** The next photo taken is made ready only once the test says so. */
export function holdPreparation(): () => void {
  let finish = () => {};
  manipulator.manipulateAsync.mockImplementationOnce(
    (uri: string) =>
      new Promise((resolve) => {
        finish = () => {
          files.set(`${uri}.jpeg`, { modificationTime: Date.now() });
          resolve({ uri: `${uri}.jpeg`, width: 0, height: 0 });
        };
      }),
  );
  return () => finish();
}

/** What `useLocalSearchParams` returns: a test sets the screen's parameters here. */
export const searchParams: Record<string, string> = {};

/** Whether the screen is the one on top: a test puts another over it, as « Envois en attente » opened from the banner. */
let focused = true;
const focusListeners = new Set<() => void>();
export const useIsFocused = () =>
  useSyncExternalStore(
    (listener) => {
      focusListeners.add(listener);
      return () => focusListeners.delete(listener);
    },
    () => focused,
  );
export function setFocused(value: boolean) {
  focused = value;
  focusListeners.forEach((listener) => listener());
}

/** « Back », as the navigation would: stopped, the screen decides; else it goes. */
let prevented: ((options: { repeat: () => void }) => void) | null = null;
export const usePreventRemove = (prevent: boolean, callback: (options: { repeat: () => void }) => void) => {
  useEffect(() => {
    prevented = prevent ? callback : null;
    return () => {
      prevented = null;
    };
  });
};
export function goBack(left: () => void) {
  if (prevented) {
    prevented({ repeat: left });
  } else {
    left();
  }
}

export function resetMocks() {
  focused = true;
  router.push.mockReset();
  router.back.mockReset();
  router.setParams.mockReset();
  picked.photos = [];
  manipulator.manipulateAsync.mockClear();
  files.clear();
  for (const key of Object.keys(searchParams)) {
    delete searchParams[key];
  }
}
