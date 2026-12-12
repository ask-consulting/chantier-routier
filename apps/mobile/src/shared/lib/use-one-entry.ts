import { randomUUID } from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * One press, one entry. `once` runs the entry and gives it its key; a second
 * press before the button shows as disabled does nothing — it would draw a
 * second key, and the API would record the same thing twice. Open again once
 * the screen is drawn with what the first one changed, never before: the next
 * press reads the emptied form.
 *
 * An entry that must keep one key over several tries (a form's own) asks none
 * here.
 */
export function useOneEntry(): { busy: boolean; once(entry: (newKey: () => string) => Promise<void>): Promise<void> } {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  useEffect(() => {
    running.current = false;
  }, [done]);
  const once = useCallback(async (entry: (newKey: () => string) => Promise<void>) => {
    // A ref, read at once: the state is not seen before the next render.
    if (running.current) {
      return;
    }
    running.current = true;
    setBusy(true);
    try {
      await entry(randomUUID);
    } finally {
      setBusy(false);
      setDone((count) => count + 1);
    }
  }, []);
  return { busy, once };
}
