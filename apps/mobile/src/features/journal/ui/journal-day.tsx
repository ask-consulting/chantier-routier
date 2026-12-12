import { ApiError, Permission, JOURNAL_ENTRY_KIND_LABELS, JOURNAL_WEATHER_LABELS, type IJournalEntry, type IJournalFacts, type IJournalWeather } from '@chantia/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useAllows } from '@/features/session/use-permission';
import { NetworkError } from '@/shared/api/http-client';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { dayOf } from '@/shared/lib/site-day';
import { radius, space, type Tone } from '@/shared/theme/tokens';
import { AppText, Badge, Button, Card, Screen } from '@/shared/ui/kit';
import { RemotePhoto } from '@/shared/ui/remote-photo';
import { fetchJournalDay } from '../api';
import { forgetDay, keepDay, readDay, type KeptDay, type KeptEntry } from '../offline/kept-day';
import { DAY_REPORT_READY } from '../report-ready';
import { correctedBy, formatDay, keptSaid, nextDay, siteTime } from '../model/day';
import { WeatherForm, WithdrawEntry } from './day-actions';

type Shown = KeptEntry & { photos?: IJournalEntry['photos'] };

const KIND_TONE: Record<IJournalEntry['kind'], Tone> = { work_done: 'neutral', incident: 'danger', visit: 'info', note: 'neutral' };

export const journalDayKey = (accountId: string, worksiteId: string, date: string) => ['journal', accountId, worksiteId, date] as const;

/**
 * A day's page of the site journal, read online: its weather, what the app
 * knows of it, and the notes in the order they were taken — withdrawn ones
 * with their reason, late ones marked. Read online, it is kept on the phone
 * without its photos nor its weather (docs/19): offline, that page is shown,
 * with the time it was read.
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
  // page read again for fresh links — once a day shown, never in a loop.
  const refreshed = useRef<string | null>(null);
  const refreshPhotos = () => {
    if (refreshed.current !== date) {
      refreshed.current = date;
      void day.refetch();
    }
  };
  const today = date >= dayOf(new Date(), 0);
  const accountId = user?.id ?? null;
  // Today's page only: the day before, read, never takes the place of the one
  // the note form reads to say the day is closed.
  useEffect(() => {
    if (accountId && day.data && day.data.date === date && date === dayOf(new Date(), 0)) {
      void keepDay(accountId, worksiteId, day.data);
    }
  }, [accountId, worksiteId, date, day.data]);
  // Offline, or the read failed: the page last read for this day, if any.
  const [read, setRead] = useState<{ of: string; found: { day: KeptDay; savedAt: number } | null } | null>(null);
  // Shown only for want of network — no answer, the request paused, a server
  // down. Refused (403, 404): the person may no longer read it, and it goes.
  const error = day.error;
  const refused = error instanceof ApiError && (error.status === 403 || error.status === 404);
  const missing = !day.data && (day.fetchStatus === 'paused' || error instanceof NetworkError || (error instanceof ApiError && error.status >= 500));
  useEffect(() => {
    if (accountId && refused) {
      void forgetDay(accountId, worksiteId);
    }
  }, [accountId, worksiteId, refused]);
  const page = `${accountId}/${worksiteId}/${date}`;
  const kept = read?.of === page ? read.found : null;
  useEffect(() => {
    let live = true;
    if (accountId && missing) {
      void readDay(accountId, worksiteId, date).then((found) => live && setRead({ of: page, found }));
    }
    return () => {
      live = false;
    };
  }, [accountId, worksiteId, date, missing, page]);
  const keptAt = (savedAt: number) => keptSaid(t, 'journal', savedAt, locale);
  const closedAt = day.data?.closedAt ?? kept?.day.closedAt ?? null;

  // Weather and withdrawals: online, on the page as just read, the day open —
  // never on a page kept on the phone, never offline.
  const online = useOnline();
  const allows = useAllows();
  const queryClient = useQueryClient();
  const [said, setSaid] = useState<{ of: string; key: string } | null>(null);
  const shown = day.data && day.data.date === date ? day.data : null;
  const open = online && shown !== null && shown.closedAt === null;
  const writes = allows(Permission.JOURNAL_WRITE, worksiteId);
  const closes = allows(Permission.JOURNAL_CLOSE, worksiteId);
  const readAgain = () => void queryClient.invalidateQueries({ queryKey: journalDayKey(accountId ?? '', worksiteId, date) });
  // The author is read from the page online only: a kept page holds no author id, and offers nothing.
  const mine = (entry: Shown) => shown?.entries.some((one) => one.id === entry.id && one.authorId === accountId) ?? false;
  const withdrawable = (entry: Shown) => open && writes && entry.withdrawnAt === null && (mine(entry) || closes);

  return (
    <Screen edges={['bottom']}>
      <View style={styles.row}>
        <Button onPress={() => onDay(nextDay(date, -1))}>{t('journal.dayBefore')}</Button>
        <Button onPress={() => onDay(nextDay(date, 1))} disabled={today}>
          {t('journal.dayAfter')}
        </Button>
      </View>
      <AppText variant="title">{formatDay(date, locale)}</AppText>
      {closedAt && (
        <Badge tone="success">
          {day.data?.closedByLabel ? t('journal.closedBy', { name: day.data.closedByLabel, time: siteTime(closedAt, locale) }) : t('journal.closed')}
        </Badge>
      )}
      {said?.of === date && <AppText>{t(said.key)}</AppText>}
      {open && writes && shown && (
        <WeatherForm
          key={`${date}-${shown.version}`}
          worksiteId={worksiteId}
          day={shown}
          onSaved={(next) => {
            queryClient.setQueryData(journalDayKey(accountId ?? '', worksiteId, date), next);
            setSaid({ of: date, key: 'journal.weatherSaved' });
          }}
          onRefused={(reason) => {
            setSaid({ of: date, key: `journal.dayErrors.${reason}` });
            readAgain();
          }}
        />
      )}
      {DAY_REPORT_READY && online && shown && writes && (
        <Button onPress={() => router.push({ pathname: '/day-report', params: { worksiteId, date } })}>{t('dayReport.prepare')}</Button>
      )}
      {day.data ? (
        <DayPage
          weather={day.data}
          facts={day.data.facts}
          entries={day.data.entries}
          onPhotoError={refreshPhotos}
          withdrawable={withdrawable}
          onWithdrawn={(refused) => {
            setSaid({ of: date, key: refused ? `journal.dayErrors.${refused}` : 'journal.withdrawnDone' });
            readAgain();
          }}
        />
      ) : kept ? (
        <>
          <AppText variant="muted">{keptAt(kept.savedAt)}</AppText>
          <DayPage weather={null} facts={kept.day.facts} entries={kept.day.entries} onPhotoError={refreshPhotos} />
        </>
      ) : missing || day.isError ? (
        <AppText variant="muted">{t('journal.loadError')}</AppText>
      ) : (
        <AppText variant="muted">{t('journal.loading')}</AppText>
      )}
    </Screen>
  );
}

/** `weather` null: a page kept on the phone, which holds none — not said as « none ». */
function DayPage({
  weather,
  facts,
  entries,
  onPhotoError,
  withdrawable = () => false,
  onWithdrawn = () => undefined,
}: {
  weather: IJournalWeather | null;
  facts: IJournalFacts;
  entries: readonly Shown[];
  onPhotoError: () => void;
  withdrawable?: (entry: Shown) => boolean;
  onWithdrawn?: (refused: string | null) => void;
}) {
  const { t, locale } = useI18n();
  return (
    <>
      <Card style={styles.card}>
        {weather && (
          <AppText>
            {t('journal.weatherTitle')} {weather.weather ? JOURNAL_WEATHER_LABELS[weather.weather][locale] : t('journal.weatherNone')}
          </AppText>
        )}
        {weather?.badWeatherDay && (
          <AppText>
            {t('journal.badWeatherDay')} {weather.badWeatherReason}
          </AppText>
        )}
        <AppText>{t('journal.attendanceFacts', { present: facts.present, absent: facts.absent, notRecorded: facts.notRecorded })}</AppText>
        <AppText variant="small">{t(facts.attendanceValidated ? 'journal.attendanceValidated' : 'journal.attendanceOpen')}</AppText>
        <AppText>{t('journal.equipment', { count: facts.equipment })}</AppText>
        <AppText>
          {facts.deliveries.length === 0 ? t('journal.noDelivery') : `${t('journal.deliveries')} ${facts.deliveries.map((delivery) => delivery.reference).join(', ')}`}
        </AppText>
      </Card>
      {entries.length === 0 ? (
        <AppText variant="muted">{t('journal.noEntry')}</AppText>
      ) : (
        entries.map((entry) => (
          <Entry
            key={entry.id}
            entry={entry}
            corrects={correctedBy(entries, entry)}
            correctedIn={entries.filter((other) => other.correctsEntryId === entry.id)}
            onPhotoError={onPhotoError}
            withdraw={withdrawable(entry) ? <WithdrawEntry entryId={entry.id} onDone={onWithdrawn} /> : null}
          />
        ))
      )}
    </>
  );
}

/** `correctedIn`: the notes on the page that correct this one — said on it, so it is not read as it stands. */
function Entry({
  entry,
  corrects,
  correctedIn,
  onPhotoError,
  withdraw,
}: {
  entry: Shown;
  corrects: Shown | null;
  correctedIn: readonly Shown[];
  onPhotoError: () => void;
  withdraw: ReactNode;
}) {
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
      {correctedIn.map((correction) => (
        <AppText key={correction.id} variant="small">
          {t('journal.correctedBy', { time: siteTime(correction.notedAt, locale), name: correction.authorLabel })}
        </AppText>
      ))}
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
      {entry.photos && entry.photos.length > 0 && (
        <View style={styles.row}>
          {entry.photos.map((photo, at) => (
            <RemotePhoto key={photo.fileId} url={photo.url} onError={onPhotoError} style={styles.thumb} label={t('journal.photo', { number: at + 1 })} />
          ))}
        </View>
      )}
      {withdraw}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  card: { padding: space.lg, gap: space.sm },
  struck: { textDecorationLine: 'line-through' },
  thumb: { width: 88, height: 88, borderRadius: radius.control },
});
