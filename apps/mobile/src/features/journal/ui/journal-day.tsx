import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_WEATHER_LABELS, type IJournalDay, type IJournalEntry } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { siteDay } from '@/features/attendance/model/attendance';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { radius, space, type Tone } from '@/shared/theme/tokens';
import { AppText, Badge, Button, Card, Screen } from '@/shared/ui/kit';
import { fetchJournalDay } from '../api';
import { correctedBy, formatDay, nextDay, siteTime } from '../model/day';

const KIND_TONE: Record<IJournalEntry['kind'], Tone> = { work_done: 'neutral', incident: 'danger', visit: 'info', note: 'neutral' };

export const journalDayKey = (accountId: string, worksiteId: string, date: string) => ['journal', accountId, worksiteId, date] as const;

/**
 * A day's page of the site journal, read online: its weather, what the app
 * knows of it, and the notes in the order they were taken — withdrawn ones
 * with their reason, late ones marked. Nothing of it is kept on the phone.
 */
export function JournalDay({ worksiteId, date, onDay }: { worksiteId: string; date: string; onDay: (date: string) => void }) {
  const { t, locale } = useI18n();
  const { user } = useSession();
  const day = useQuery({
    queryKey: journalDayKey(user?.id ?? '', worksiteId, date),
    queryFn: () => fetchJournalDay(worksiteId, date),
    // Read for a known account only: its key never names nobody.
    enabled: Boolean(user?.id),
    networkMode: 'online',
    gcTime: 60_000,
  });
  // A signed link lives a short while: a photo that no longer loads has the
  // page read again for fresh links — once, never in a loop.
  const refreshed = useRef(false);
  const refreshPhotos = () => {
    if (!refreshed.current) {
      refreshed.current = true;
      void day.refetch();
    }
  };
  const today = date >= siteDay();

  return (
    <Screen>
      <View style={styles.row}>
        <Button onPress={() => onDay(nextDay(date, -1))}>{t('journal.dayBefore')}</Button>
        <Button onPress={() => onDay(nextDay(date, 1))} disabled={today}>
          {t('journal.dayAfter')}
        </Button>
      </View>
      <AppText variant="title">{formatDay(date, locale)}</AppText>
      {day.data?.closedAt && (
        <Badge tone="success">
          {day.data.closedByLabel ? t('journal.closedBy', { name: day.data.closedByLabel, time: siteTime(day.data.closedAt, locale) }) : t('journal.closed')}
        </Badge>
      )}
      {day.isPending && <AppText variant="muted">{t('journal.loading')}</AppText>}
      {day.isError && <AppText variant="muted">{t('journal.loadError')}</AppText>}
      {day.data && <DayPage day={day.data} onPhotoError={refreshPhotos} />}
    </Screen>
  );
}

function DayPage({ day, onPhotoError }: { day: IJournalDay; onPhotoError: () => void }) {
  const { t, locale } = useI18n();
  const { facts } = day;
  return (
    <>
      <Card style={styles.card}>
        <AppText>
          {t('journal.weatherTitle')} {day.weather ? JOURNAL_WEATHER_LABELS[day.weather][locale] : t('journal.weatherNone')}
        </AppText>
        {day.badWeatherDay && (
          <AppText>
            {t('journal.badWeatherDay')} {day.badWeatherReason}
          </AppText>
        )}
        <AppText>{t('journal.attendanceFacts', { present: facts.present, absent: facts.absent, notRecorded: facts.notRecorded })}</AppText>
        <AppText variant="small">{t(facts.attendanceValidated ? 'journal.attendanceValidated' : 'journal.attendanceOpen')}</AppText>
        <AppText>{t('journal.equipment', { count: facts.equipment })}</AppText>
        <AppText>
          {facts.deliveries.length === 0 ? t('journal.noDelivery') : `${t('journal.deliveries')} ${facts.deliveries.map((delivery) => delivery.reference).join(', ')}`}
        </AppText>
      </Card>
      {day.entries.length === 0 ? (
        <AppText variant="muted">{t('journal.noEntry')}</AppText>
      ) : (
        day.entries.map((entry) => <Entry key={entry.id} entry={entry} corrects={correctedBy(day.entries, entry)} onPhotoError={onPhotoError} />)
      )}
    </>
  );
}

function Entry({ entry, corrects, onPhotoError }: { entry: IJournalEntry; corrects: IJournalEntry | null; onPhotoError: () => void }) {
  const { t, locale } = useI18n();
  const withdrawn = entry.withdrawnAt !== null;
  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <Badge tone={KIND_TONE[entry.kind]}>{JOURNAL_ENTRY_KIND_LABELS[entry.kind][locale]}</Badge>
        <AppText>{entry.authorLabel}</AppText>
        <AppText variant="muted">{siteTime(entry.notedAt, locale)}</AppText>
        {entry.late && <Badge tone="info">{t('journal.late')}</Badge>}
        {withdrawn && <Badge>{t('journal.withdrawn')}</Badge>}
      </View>
      {corrects && <AppText variant="small">{t('journal.corrects', { time: siteTime(corrects.notedAt, locale), name: corrects.authorLabel })}</AppText>}
      <AppText variant={withdrawn ? 'muted' : undefined} style={withdrawn ? styles.struck : undefined}>
        {entry.text}
      </AppText>
      {withdrawn && (
        <AppText variant="small">
          {entry.withdrawnByLabel ? t('journal.withdrawnBy', { name: entry.withdrawnByLabel, reason: entry.withdrawnReason ?? '' }) : entry.withdrawnReason}
        </AppText>
      )}
      {(entry.taskLabel || entry.taskDropped) && <AppText variant="small">{entry.taskLabel ?? t('journal.taskDropped')}</AppText>}
      {entry.clockAdjusted && <AppText variant="small">{t('journal.clockAdjusted')}</AppText>}
      {entry.photos.length > 0 && (
        <View style={styles.row}>
          {entry.photos.map((photo, at) => (
            <Image key={photo.fileId} source={{ uri: photo.url }} onError={onPhotoError} style={styles.thumb} accessibilityLabel={t('journal.photo', { number: at + 1 })} />
          ))}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  card: { padding: space.lg, gap: space.sm },
  struck: { textDecorationLine: 'line-through' },
  thumb: { width: 88, height: 88, borderRadius: radius.control },
});
