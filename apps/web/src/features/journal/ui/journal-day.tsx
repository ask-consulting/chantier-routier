'use client';

import { useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Alert, Badge, Button, Card, CardBody, EmptyState, Skeleton } from '@/shared/ui';
import { useJournalDay } from '../api/journal.queries';
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_WEATHER_LABELS, Permission, type IJournalDay, type IJournalEntry } from '@chantia/shared';
import { usePermission } from '@/features/auth';
import type { Locale } from '@/shared/i18n/config';
import { correctedBy, formatDay, siteTime } from '../model/journal-view';
import { JournalNoteForm } from './journal-note-form';

const KIND_TONE = { work_done: 'neutral', incident: 'danger', visit: 'info', note: 'neutral' } as const;

/**
 * A day's page: its weather, what the app knows of it (attendance, machines,
 * deliveries), and the notes in the order they were taken — withdrawn ones
 * struck through with their reason, late ones marked. Read only: writing comes
 * in a next step.
 */
export function JournalDay({ worksiteId, date, onBack }: { worksiteId: string; date: string; onBack: () => void }) {
  const t = useTranslations('journal');
  const locale = useLocale();
  const day = useJournalDay(worksiteId, date);
  // On this worksite: a right to write elsewhere does not open the form here.
  const writes = usePermission(Permission.JOURNAL_WRITE, worksiteId);
  // A signed link lives a short while: a photo that no longer loads has the
  // page read again for fresh links — once while the page is open, so a link
  // that fails for another reason never has it read in a loop.
  const refreshed = useRef(false);
  const refreshPhotos = () => {
    if (!refreshed.current) {
      refreshed.current = true;
      void day.refetch();
    }
  };

  return (
    <div className="flex flex-col gap-section">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={onBack}>
          {t('back')}
        </Button>
        <h3 className="text-lg font-semibold">{formatDay(date, locale)}</h3>
        {day.data?.closedAt && (
          <Badge tone="success">
            {day.data.closedByLabel ? t('closedBy', { name: day.data.closedByLabel, time: siteTime(day.data.closedAt, locale) }) : t('closed')}
          </Badge>
        )}
      </div>
      {day.isPending && <Skeleton className="h-40" />}
      {day.isError && <Alert tone="danger">{t('loadError')}</Alert>}
      {day.data && writes && <JournalNoteForm worksiteId={worksiteId} date={date} closed={day.data.closedAt !== null} />}
      {day.data && <DayPage day={day.data} onPhotoError={refreshPhotos} />}
    </div>
  );
}

function DayPage({ day, onPhotoError }: { day: IJournalDay; onPhotoError: () => void }) {
  const t = useTranslations('journal');
  const locale = useLocale() as Locale;
  const { facts } = day;
  return (
    <>
      <Card>
        <CardBody className="flex flex-col gap-2 text-sm">
          <p>
            <span className="font-medium">{t('weatherTitle')}</span> {day.weather ? JOURNAL_WEATHER_LABELS[day.weather][locale] : t('weatherNone')}
            {day.badWeatherDay && (
              <>
                {' '}
                <Badge tone="signal">{t('badWeatherDay')}</Badge> <span>{day.badWeatherReason}</span>
              </>
            )}
          </p>
          <p>
            <span className="font-medium">{t('attendance')}</span>{' '}
            {t('attendanceFacts', { present: facts.present, absent: facts.absent, notRecorded: facts.notRecorded })}{' '}
            <Badge tone={facts.attendanceValidated ? 'success' : 'neutral'}>{t(facts.attendanceValidated ? 'attendanceValidated' : 'attendanceOpen')}</Badge>
          </p>
          <p>
            <span className="font-medium">{t('equipment')}</span> {facts.equipment}
          </p>
          <p>
            <span className="font-medium">{t('deliveries')}</span>{' '}
            {facts.deliveries.length === 0 ? t('noDelivery') : facts.deliveries.map((delivery) => delivery.reference).join(', ')}
          </p>
        </CardBody>
      </Card>
      {day.entries.length === 0 ? (
        <EmptyState title={t('noEntryTitle')} description={t('noEntryDescription')} />
      ) : (
        <ol className="flex flex-col gap-3">
          {day.entries.map((entry) => (
            <Entry key={entry.id} entry={entry} corrects={correctedBy(day.entries, entry)} onPhotoError={onPhotoError} />
          ))}
        </ol>
      )}
    </>
  );
}

function Entry({ entry, corrects, onPhotoError }: { entry: IJournalEntry; corrects: IJournalEntry | null; onPhotoError: () => void }) {
  const t = useTranslations('journal');
  const locale = useLocale() as Locale;
  const withdrawn = entry.withdrawnAt !== null;
  return (
    <li>
      <Card>
        <CardBody className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={KIND_TONE[entry.kind]}>{JOURNAL_ENTRY_KIND_LABELS[entry.kind][locale]}</Badge>
            <span className="font-medium">{entry.authorLabel}</span>
            <span className="text-fg-muted tabular-nums">{siteTime(entry.notedAt, locale)}</span>
            {entry.late && <Badge tone="info">{t('late')}</Badge>}
            {withdrawn && <Badge tone="neutral">{t('withdrawn')}</Badge>}
          </div>
          {corrects && <p className="text-xs text-fg-muted">{t('corrects', { time: siteTime(corrects.notedAt, locale), name: corrects.authorLabel })}</p>}
          <p className={withdrawn ? 'whitespace-pre-line text-fg-muted line-through' : 'whitespace-pre-line'}>{entry.text}</p>
          {withdrawn && (
            <p className="text-xs text-fg-muted">
              {entry.withdrawnByLabel ? t('withdrawnBy', { name: entry.withdrawnByLabel, reason: entry.withdrawnReason ?? '' }) : entry.withdrawnReason}
            </p>
          )}
          {(entry.taskLabel || entry.taskDropped) && (
            <p className="text-xs text-fg-muted">{entry.taskLabel ?? t('taskDropped')}</p>
          )}
          {entry.clockAdjusted && <p className="text-xs text-fg-muted">{t('clockAdjusted')}</p>}
          {entry.photos.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {entry.photos.map((photo, index) => (
                <a key={photo.fileId} href={photo.url} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed link, not an asset Next can optimise */}
                  <img src={photo.url} alt={t('photo', { index: index + 1 })} onError={onPhotoError} className="size-24 rounded-control object-cover" />
                </a>
              ))}
            </div>
          )}
        </CardBody>
      </Card>
    </li>
  );
}
