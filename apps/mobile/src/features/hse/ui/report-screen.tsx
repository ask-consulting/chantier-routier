import { HSE_LIMITS, HseEventKind, HseSeverity, hseEventIsLate, hseEventProblems, Permission } from '@chantia/shared';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { siteDay } from '@/features/attendance/model/attendance';
import { TeamOffline, useReportTeam } from '../team';
import { useNotKnown } from '@/features/session/ui/not-known';
import { formatDay } from '@/features/journal/model/day';
import { useSession } from '@/features/session/session-provider';
import { useAllows } from '@/features/session/use-permission';
import { useWorksites } from '@/features/worksites/queries';
import { useOneEntry } from '@/shared/lib/use-one-entry';
import { useKeptWords } from '@/shared/offline/not-kept';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { workerLabel, worksiteLabels } from '@/shared/lib/same-names';
import { radius, space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Card, Chip, Screen } from '@/shared/ui/kit';
import { occurredAtOf, offeredDays, siteClock } from '../model/occurred';
import { useHseQueue } from '../offline/queue-provider';
import { discardFile } from '@/shared/offline/photo-store';
import { AlikeNote } from '@/shared/ui/alike-note';
import { ReportPhotos, useReportPhotos } from './report-photos';
import { problemLimit } from '../model/problem-limit';

/** A name from the API, isolated: an Arabic name never turns the chip's sentence around, nor a Latin one an Arabic screen. */
const isolate = (text: string) => `\u2068${text}\u2069`;

const SEVERITIES = [HseSeverity.FIRST_AID, HseSeverity.MEDICAL, HseSeverity.LOST_TIME, HseSeverity.SERIOUS];

/**
 * A safety report from the « + » (docs/36 §4): what happened, then — for an
 * accident — who was hurt, picked from the chosen day's team, never typed, and how
 * serious; a near miss is three fields. It goes to the queue: sent at once
 * with network, kept on the phone without, seven days at most, its photos
 * with it (never in the gallery); nothing read back is kept.
 */
export function ReportScreen() {
  const colors = useColors();
  const words = useKeptWords('hse');
  const { t, locale } = useI18n();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const allows = useAllows();
  const queue = useHseQueue();
  const list = useWorksites(accountId);
  const worksites = (list.data?.value ?? []).filter((worksite) => allows(Permission.HSE_REPORT, worksite.id));
  const [chosen, setChosen] = useState<string | null>(null);
  const worksiteId = chosen ?? (worksites.length === 1 ? worksites[0]!.id : null);
  const [kind, setKind] = useState(HseEventKind.ACCIDENT);
  const [day, setDay] = useState(() => siteDay());
  const [time, setTime] = useState(() => siteClock(new Date()));
  const [description, setDescription] = useState('');
  // Worker ids only: the names are the day's team's, read where they are shown.
  const [victims, setVictims] = useState<string[]>([]);
  const [severity, setSeverity] = useState<HseSeverity | null>(null);
  const [more, setMore] = useState(false);
  const [place, setPlace] = useState('');
  const [actions, setActions] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const photos = useReportPhotos();
  const { busy, once } = useOneEntry();
  // A worksite chosen before the rights changed: nothing read without hse:report there.
  const team = useReportTeam(accountId, worksiteId, day, worksiteId !== null && allows(Permission.HSE_REPORT, worksiteId));
  const accident = kind === HseEventKind.ACCIDENT;
  const occurredAt = occurredAtOf(day, time);
  const field = [styles.field, { borderColor: colors.border, color: colors.fg, backgroundColor: colors.surfaceRaised }];

  const notKnown = useNotKnown(list);
  if (notKnown) {
    return notKnown;
  }
  if (worksites.length === 0) {
    return (
      <Screen>
        <AppText>{t('hse.form.noWorksite')}</AppText>
      </Screen>
    );
  }

  const submit = async () => {
    const trimmed = { description: description.trim(), place: place.trim(), actions: actions.trim() };
    if (!worksiteId) return setError('hse.form.chooseWorksite');
    if (!occurredAt) return setError('hse.form.badTime');
    const problems = hseEventProblems(
      { requestId: '', kind, occurredAt, description: trimmed.description, ...(accident ? { victims, ...(severity ? { severity } : {}) } : {}) },
      new Date(),
    );
    if (trimmed.description.length === 0) return setError('hse.form.descriptionRequired');
    if (problems.length > 0) return setError(`hse.form.problem.${problems[0]!.code.split('.').pop()}`);
    await once(async () => {
      // The queue's from here: the screen left meanwhile deletes none of them.
      const uris = photos.release();
      try {
        await queue.report(
          {
            worksiteId,
            kind,
            occurredAt,
            description: trimmed.description,
            ...(trimmed.place ? { place: trimmed.place } : {}),
            ...(trimmed.actions ? { immediateActions: trimmed.actions } : {}),
            ...(accident ? { victims, severity: severity! } : {}),
          },
          uris,
        );
      } catch {
        // Not kept on the phone: said, what was typed still there; its photos, held by nobody now, go.
        uris.forEach(discardFile);
        return setError('hse.form.notKept');
      }
      setDescription('');
      setVictims([]);
      setSeverity(null);
      setPlace('');
      setActions('');
      setError(null);
      setSent(true);
    });
  };

  return (
    <Screen>
      {worksites.length > 1 && (
        <View style={styles.wrap}>
          {worksites.map((worksite, index) => (
            <Chip
              key={worksite.id}
              on={worksiteId === worksite.id}
              label={worksiteLabels(worksites)[index]!}
              onPress={() => {
                // Another worksite, another team: none of this one's hurt goes with it. The same one again changes nothing.
                if (worksite.id !== worksiteId) {
                  setChosen(worksite.id);
                  setVictims([]);
                }
              }}
            />
          ))}
        </View>
      )}
      <Card style={styles.card}>
        <View accessibilityRole="radiogroup" style={styles.wrap}>
          {[HseEventKind.ACCIDENT, HseEventKind.NEAR_MISS].map((one) => (
            <Chip key={one} on={kind === one} label={t(`pending.detail.hse.${one}`)} onPress={() => setKind(one)} />
          ))}
        </View>
        <TextInput value={description} onChangeText={setDescription} multiline accessibilityLabel={t('hse.form.description')} placeholder={t('hse.form.description')} placeholderTextColor={colors.fgSubtle} maxLength={HSE_LIMITS.descriptionMax} style={[field, { minHeight: 96 }]} />
        <AppText variant="small">{t('hse.form.factsNotBlame')}</AppText>
        <AppText variant="muted">{t('hse.form.when')}</AppText>
        <View style={styles.wrap}>
          {offeredDays(new Date()).map((one) => (
            <Chip
              key={one}
              on={day === one}
              label={formatDay(one, locale)}
              onPress={() => {
                // The team proposed is that day's: the hurt are chosen again — unless it is the same day.
                if (one !== day) {
                  setDay(one);
                  setVictims([]);
                }
              }}
            />
          ))}
        </View>
        <TextInput value={time} onChangeText={setTime} accessibilityLabel={t('hse.form.time')} keyboardType="numbers-and-punctuation" maxLength={5} style={[field, { minWidth: 96, alignSelf: 'flex-start' }]} />
        {occurredAt && hseEventIsLate(occurredAt, new Date()) && <AppText style={{ color: colors.dangerOnSubtle }}>{t('hse.form.late')}</AppText>}
      </Card>
      {accident && (
        <Card style={styles.card}>
          <AppText variant="muted">{t('hse.form.victims')}</AppText>
          {team.data ? (
            team.data.length === 0 ? (
              <AppText>{t('hse.form.teamEmpty')}</AppText>
            ) : (
              <View style={styles.wrap}>
                {team.data.map((one) => {
                  const on = victims.includes(one.workerId);
                  return (
                    <Chip
                      key={one.workerId}
                      on={on}
                      label={isolate(workerLabel(one.name, one, t))}
                      onPress={() => setVictims(on ? victims.filter((victim) => victim !== one.workerId) : [...victims, one.workerId].slice(0, HSE_LIMITS.victimsMax))}
                    />
                  );
                })}
              </View>
            )
          ) : (
            <AppText>{t(team.error instanceof TeamOffline ? 'hse.form.teamOffline' : team.isError ? 'hse.form.teamUnreadable' : 'hse.form.teamLoading')}</AppText>
          )}
          {team.data && <AlikeNote of={team.data} />}
          <AppText variant="muted">{t('hse.form.severity')}</AppText>
          <View accessibilityRole="radiogroup" style={styles.wrap}>
            {SEVERITIES.map((one) => (
              <Chip key={one} on={severity === one} label={t(`hse.severity.${one}`)} onPress={() => setSeverity(one)} />
            ))}
          </View>
        </Card>
      )}
      <Card style={styles.card}>
        <ReportPhotos held={photos} />
      </Card>
      <Button onPress={() => setMore(!more)}>{t(more ? 'hse.form.less' : 'hse.form.more')}</Button>
      {more && (
        <Card style={styles.card}>
          <TextInput value={place} onChangeText={setPlace} accessibilityLabel={t('hse.form.place')} placeholder={t('hse.form.place')} placeholderTextColor={colors.fgSubtle} maxLength={HSE_LIMITS.placeMax} style={field} />
          <TextInput value={actions} onChangeText={setActions} multiline accessibilityLabel={t('hse.form.immediateActions')} placeholder={t('hse.form.immediateActions')} placeholderTextColor={colors.fgSubtle} maxLength={HSE_LIMITS.immediateActionsMax} style={field} />
        </Card>
      )}
      {error && (
        <View accessibilityRole="alert" style={[styles.box, { backgroundColor: colors.dangerSubtle }]}>
          <AppText style={{ color: colors.dangerOnSubtle }}>{t(error, { max: problemLimit(error) })}</AppText>
        </View>
      )}
      {sent && !error && <AppText>{t(words('hse.form.queued'))}</AppText>}
      <Button variant="primary" style={{ minHeight: 52 }} onPress={() => void submit()} disabled={busy || photos.busy}>
        {t('hse.form.send')}
      </Button>
      <MyReports />
    </Screen>
  );
}

/** The reports still on the phone: waiting, or refused and readable until taken off. */
function MyReports() {
  const { t } = useI18n();
  const { reports, discard, restart, sendWithoutPhotos } = useHseQueue();
  return (
    <>
      {reports.map((report) => (
        <Card key={report.key} style={styles.card}>
          <AppText style={{ fontWeight: '700' }}>{t(`pending.detail.hse.${report.kind}`)}</AppText>
          <AppText numberOfLines={3}>{report.description}</AppText>
          <AppText variant="muted">{t(report.refused ?? (report.photoLost ? 'hse.form.photoLost' : 'hse.form.waiting'))}</AppText>
          {(report.refused || report.photoLost) && (
            <View style={styles.wrap}>
              {report.refused === 'hse.refused.space' && (
                <>
                  <Button onPress={() => void restart(report.key)}>{t('hse.form.retry')}</Button>
                  <Button onPress={() => void sendWithoutPhotos(report.key)}>{t('hse.form.sendWithoutUnsent', { count: (report.photos ?? []).filter((photo) => !photo.fileId).length })}</Button>
                </>
              )}
              {(report.refused === 'hse.refused.requestIdTaken' || report.refused === 'hse.refused.photos') && <Button onPress={() => void restart(report.key)}>{t('hse.form.restart')}</Button>}
              {(report.refused === 'hse.refused.photos' || (!report.refused && report.photoLost)) && (
                <Button onPress={() => void sendWithoutPhotos(report.key)}>{t(report.refused ? 'journal.sendWithoutPhotos' : 'hse.form.sendWithoutLost')}</Button>
              )}
              <Button onPress={() => discard(report.key)}>{t('hse.form.discard')}</Button>
            </View>
          )}
        </Card>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.md },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  field: { borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space.md, paddingVertical: space.sm, fontSize: text.md, minHeight: 44 },
  box: { padding: space.md, borderRadius: radius.control },
});
