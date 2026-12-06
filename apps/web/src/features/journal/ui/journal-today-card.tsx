'use client';

import { useLocale, useTranslations } from 'next-intl';
import { JOURNAL_WEATHER_LABELS } from '@chantia/shared';
import { Badge, ButtonLink, Card, CardBody } from '@/shared/ui';
import { JournalIcon } from '@/shared/lib/icons';
import type { Locale } from '@/shared/i18n/config';
import { useJournalDays } from '../api/journal.queries';
import { siteToday } from '../model/journal-view';

/**
 * Today's journal on the worksite's home: its weather, its notes, closed or
 * not — and the way to its page. Not in docs/19: a shortcut, so that the
 * day's page is one tap from where the day starts.
 */
export function JournalTodayCard({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('journal');
  const locale = useLocale() as Locale;
  const today = siteToday();
  const days = useJournalDays(worksiteId, { from: today, to: today });
  const day = days.data?.find((one) => one.date === today);

  return (
    <Card>
      <CardBody className="flex flex-wrap items-center gap-3">
        <JournalIcon className="size-5 shrink-0 text-fg-muted" aria-hidden />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="font-semibold">{t('todayTitle')}</span>
          {day && (
            <span className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
              <span>{day.weather ? JOURNAL_WEATHER_LABELS[day.weather][locale] : t('weatherNone')}</span>
              <span aria-hidden>·</span>
              <span>{day.entryCount === 0 ? t('noEntry') : t('entryCount', { count: day.entryCount })}</span>
              {day.incidentCount > 0 && <Badge tone="danger">{t('incidentCount', { count: day.incidentCount })}</Badge>}
              {day.closedAt && <Badge tone="success">{t('closed')}</Badge>}
            </span>
          )}
        </div>
        <ButtonLink href={`/journal?date=${today}`} variant="secondary" size="sm">
          {t('openToday')}
        </ButtonLink>
      </CardBody>
    </Card>
  );
}
