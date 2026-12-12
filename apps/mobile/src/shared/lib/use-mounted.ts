import { useEffect, useRef, type RefObject } from 'react';

/** Whether the screen is still there, for what comes back later — an answer, a question left open: gone, nothing more is sent from it. */
export function useMounted(): RefObject<boolean> {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}
