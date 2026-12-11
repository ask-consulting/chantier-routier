'use client';

import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { Locale } from '@chantia/shared';
import { useToast } from '@/shared/ui/toast';
import { updatePreferences } from '../api/auth.api';
import { useSession } from './session-provider';

const ACCOUNT_LOCALES: readonly string[] = Object.values(Locale);

/**
 * The language chosen, kept on the account too (`PATCH /auth/preferences`):
 * notifications and emails are then written in it. Called on a real change
 * only — never on loading, so it can never loop — and once: a failure is not
 * retried. Signed out, or a value shared does not know: nothing is sent.
 *
 * The screen keeps the language chosen whatever the answer — the cookie holds
 * it; a failure is only said, discreetly.
 */
/** Rendered by the toast: worded in the language shown then — the one just chosen, never the one left. */
function LocaleNotSaved() {
  const t = useTranslations('settings');
  return <>{t('localeNotSaved')}</>;
}

export function useSaveLocale(): (locale: string) => void {
  const { user } = useSession();
  const toast = useToast();
  const save = useMutation({ mutationFn: (locale: Locale) => updatePreferences({ locale }), retry: false });
  const { mutate } = save;
  return useCallback(
    (locale: string) => {
      if (user === null || !ACCOUNT_LOCALES.includes(locale)) {
        return;
      }
      // A warning, not a success: the language is changed here, only not kept on the account.
      mutate(locale as Locale, { onError: () => toast(<LocaleNotSaved />, 'warning') });
    },
    [user, mutate, toast],
  );
}
