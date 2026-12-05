import { type Locale } from '@chantia/shared';
import { getLocales } from 'expo-localization';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { formatAmount, relativeTime } from '@/shared/lib/format';
import { applyDirection } from './direction';
import { isRightToLeft, resolveLocale, translate } from './i18n';

interface I18nValue {
  locale: Locale;
  /** A message by its dotted key, `{name}` filled in. */
  t(key: string, values?: Record<string, string | number>): string;
  /** False until the layout's direction is settled — a reload may be under way. */
  ready: boolean;
  /** The direction did not apply after its one reload: the app says to restart it. */
  restartNeeded: boolean;
  /** Amounts and times in the language spoken — Latin digits in both. */
  formatAmount(minor: number, digits?: number): string;
  relativeTime(minutesAgo: number): string;
}

const I18nContext = createContext<I18nValue | null>(null);

/**
 * The language the app speaks — the account's choice, else the phone's, else
 * French — and the direction it is laid out in. Given the account's locale
 * once the session is known (`null` while it is not, or signed out).
 */
export function I18nProvider({ accountLocale, known, children }: { accountLocale: string | null | undefined; known: boolean; children: ReactNode }) {
  const locale = resolveLocale(accountLocale, getLocales()[0]?.languageCode);
  const [ready, setReady] = useState(false);
  const [restartNeeded, setRestartNeeded] = useState(false);

  useEffect(() => {
    if (!known) {
      return;
    }
    let live = true;
    void applyDirection(isRightToLeft(locale)).then((direction) => {
      // Reloading: nothing more is shown until the app starts again.
      if (live && direction !== 'reloading') {
        setRestartNeeded(direction === 'restartNeeded');
        setReady(true);
      }
    });
    return () => {
      live = false;
    };
  }, [locale, known]);

  const t = useCallback((key: string, values?: Record<string, string | number>) => translate(locale, key, values), [locale]);
  const value = useMemo(
    () => ({
      locale,
      t,
      ready,
      restartNeeded,
      formatAmount: (minor: number, digits?: number) => formatAmount(minor, digits, locale),
      relativeTime: (minutesAgo: number) => relativeTime(minutesAgo, locale),
    }),
    [locale, t, ready, restartNeeded],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) {
    throw new Error('useI18n outside I18nProvider');
  }
  return value;
}
