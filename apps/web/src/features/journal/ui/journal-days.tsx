'use client';

import { useLocale, useTranslations } from 'next-intl';
import { JOURNAL_WEATHER_LABELS } from '@chantia/shared';
import type { Locale } from '@/shared/i18n/config';
import { Alert, Badge, EmptyState, Skeleton } from '@/shared/ui';
import { useJournalDays } from '../api/journal.queries';
import { formatDay } from '../model/journal-view';

/**
 * The worksite's last 31 days, the latest first — empty ones included, so a
 * day nobody wrote is seen as such. A day opens its page.
 */
export function JournalDays({ worksiteId, onOpen }: { worksiteId: string; onOpen: (date: string) => void }) {
  const t = useTranslations('journal');
  const locale = useLocale() as Locale;
  const days = useJournalDays(worksiteId);

  if (days.isPending) {
    return <Skeleton className="h-24" />;
  }
  if (days.isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  if (days.data.length === 0) {
    return <EmptyState title={t('emptyTitle')} description={t('emptyDescription')} />;
  }
  return (
    <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
      {days.data.map((day) => (
        <li key={day.date}>
          <button
            type="button"
            onClick={() => onOpen(day.date)}
            className="flex w-full flex-wrap items-center gap-2 px-4 py-3 text-start hover:bg-surface-muted"
          >
            <span className="font-medium">{formatDay(day.date, locale)}</span>
            {day.weather && <span className="text-sm text-fg-muted">{JOURNAL_WEATHER_LABELS[day.weather][locale]}</span>}
            {day.badWeatherDay && <Badge tone="signal">{t('badWeatherDay')}</Badge>}
            <span className="ms-auto flex flex-wrap items-center gap-2 text-sm text-fg-muted">
              {day.entryCount === 0 ? t('noEntry') : t('entryCount', { count: day.entryCount })}
              {day.incidentCount > 0 && <Badge tone="danger">{t('incidentCount', { count: day.incidentCount })}</Badge>}
              {day.lateCount > 0 && <Badge tone="info">{t('lateCount', { count: day.lateCount })}</Badge>}
              {day.closedAt && <Badge tone="success">{t('closed')}</Badge>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
