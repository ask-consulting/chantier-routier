'use client';

import { useTranslations } from 'next-intl';
import { SettingsNav } from './settings-shell';

export function SettingsIndex() {
  const t = useTranslations('settingsNav');
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-section">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
        <p className="text-fg-muted">{t('description')}</p>
      </header>
      <SettingsNav variant="tiles" />
    </div>
  );
}
