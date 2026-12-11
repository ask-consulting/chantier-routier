'use client';

import { useTranslations } from 'next-intl';
import { Card } from '@/shared/ui';
import { useSaveLocale } from '@/features/auth';
import { LocaleSwitcher } from '@/shared/i18n/locale-switcher';
import { ThemeToggle } from '@/shared/theme/theme-toggle';

/** One's own preferences: the language and the theme. */
export function PreferencesPage() {
  // The language chosen, kept on the account too: notifications and emails follow it.
  const saveLocale = useSaveLocale();
  const t = useTranslations('menu');
  const tNav = useTranslations('settingsNav');
  return (
    <section className="flex max-w-xl flex-col gap-section">
      <h1 className="text-2xl font-semibold tracking-tight">{tNav('entry.preferences')}</h1>
      <Card className="flex flex-col gap-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-fg-muted">{t('language')}</span>
          <LocaleSwitcher onChosen={saveLocale} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-fg-muted">{t('theme')}</span>
          <ThemeToggle />
        </div>
      </Card>
    </section>
  );
}
