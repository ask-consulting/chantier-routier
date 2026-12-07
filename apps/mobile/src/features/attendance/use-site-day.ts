import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { siteDay } from './model/attendance';

/**
 * The day on the worksite's clock: checked every minute, and when the app
 * comes back to the foreground — a tap after midnight is the next day's.
 */
export function useSiteDay(): string {
  const [today, setToday] = useState(() => siteDay());
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        setToday(siteDay());
      }
    });
    const minute = setInterval(() => setToday(siteDay()), 60_000);
    return () => {
      listener.remove();
      clearInterval(minute);
    };
  }, []);
  return today;
}
