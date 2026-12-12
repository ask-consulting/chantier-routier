import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { leaveChangeNeedsVersion, AbsenceKind, AbsencePart, Permission, type IDayAbsence, type IRecordAttendance } from '@chantia/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, CircleCheck, CloudOff, Lock } from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { keptSaid } from '@/features/journal/model/day';
import { I18nManager, Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '@/features/session/session-provider';
import { usePermission, useAccessKnown } from '@/features/session/use-permission';
import { RightsPending } from '@/features/session/rights-pending';
import { perhapsDone } from '@/shared/api/http-client';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { worksiteLabels } from '@/shared/lib/same-names';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text } from '@/shared/theme/tokens';
import { AppText, Avatar, Button, Card, Chip, Screen } from '@/shared/ui/kit';
import { FORM_SCROLL } from '@/shared/ui/above-keyboard';
import { useTextRoom } from '@/shared/ui/text-room';
import { ABSENCE_KIND_READY } from '../absence-ready';
import { attendanceKeys } from '../api';
import { lastWorksite, rememberWorksite } from '../last-worksite';
import { attendanceError, dayLabel, isLeave, sameAbsence, leaveAtStake, MAX_REASON, readError, reasonError } from '../model/attendance';
import { useAttendanceQueue } from '../offline/queue-provider';
import type { KeptDay, KeptWorksite } from '../offline/storage';
import { useAttendanceDay, useCorrectAttendance, useMyWorksites, useValidateDay } from '../queries';
import { useRollCallPosition } from '../position/use-roll-call-position';
import { useSiteDay } from '../use-site-day';
import { LikeYesterday } from './like-yesterday';

type Entry = KeptDay['entries'][number];

/** A validation or a correction sent without an answer, and the day shown then, by when it was read. */
type Doubt = { readAt: number } & ({ what: 'validation' } | { what: 'correction'; workerId: string; name: string; present: boolean });

/** A name inside a sentence shown: isolated, so a Latin name keeps its place in an Arabic one. Never in what is read aloud. */
const isolated = (name: string) => `\u2068${name}\u2069`;

/**
 * The roll call of the day: the worksite first — the last one chosen by this
 * account, if it is still one of theirs — then everybody expected on it, one
 * tap each. Without network it goes on: the list is the one last read, and
 * the taps wait on the phone until they can be sent.
 */
export function RollCallScreen() {
  const { user } = useSession();
  const accountId = user?.id ?? null;
  return accountId ? <Chooser accountId={accountId} /> : null;
}

function Chooser({ accountId }: { accountId: string }) {
  const { t } = useI18n();
  const worksites = useMyWorksites(accountId);
  const today = useSiteDay();
  const [chosen, setChosen] = useState<string | null>(null);
  // Opened from a worksite's page (« Pointer »): that worksite — shown only if it is one of the person's.
  const { worksite: asked } = useLocalSearchParams<{ worksite?: string }>();
  const [askedSeen, setAskedSeen] = useState<string | undefined>(undefined);
  if (asked !== askedSeen) {
    setAskedSeen(asked);
    if (asked) {
      setChosen(asked);
    }
  }

  const list = worksites.data?.value;
  useEffect(() => {
    if (!list) {
      return;
    }
    let live = true;
    void lastWorksite(accountId).then((kept) => {
      if (!live) {
        return;
      }
      const still = kept !== null && list.some((worksite) => worksite.id === kept) ? kept : null;
      // One worksite only: there is nothing to choose.
      setChosen((current) => current ?? still ?? (list.length === 1 ? list[0]!.id : null));
    });
    return () => {
      live = false;
    };
  }, [accountId, list]);


  // A worksite the person is no longer on is not shown, even if it was chosen.
  const worksite = list?.find((candidate) => candidate.id === chosen) ?? null;

  const choose = (id: string) => {
    setChosen(id);
    void rememberWorksite(accountId, id);
  };

  if (worksites.isPending) {
    return (
      <Screen>
        <AppText variant="muted">{t('attendance.loadingWorksites')}</AppText>
      </Screen>
    );
  }
  if (worksites.isError) {
    return (
      <Screen>
        <Card style={styles.card}>
          <AppText>{t(readError(worksites.error))}</AppText>
          <Button onPress={() => void worksites.refetch()}>{t('attendance.retry')}</Button>
        </Card>
      </Screen>
    );
  }
  if (worksites.data.value.length === 0) {
    return (
      <Screen>
        <Card style={styles.card}>
          <AppText variant="title">{t('attendance.title')}</AppText>
          <AppText variant="muted">{t('attendance.noWorksite')}</AppText>
        </Card>
      </Screen>
    );
  }

  return (
    <Screen>
      {worksites.data.value.length > 1 ? (
        <View style={styles.choices} accessibilityLabel={t('attendance.worksiteToMark')}>
          {worksites.data.value.map((candidate, index) => (
            <Chip key={candidate.id} on={candidate.id === worksite?.id} label={worksiteLabels(worksites.data.value)[index]!} onPress={() => choose(candidate.id)} />
          ))}
        </View>
      ) : null}
      {worksite ? (
        <Readable worksiteId={worksite.id}>
          {/* Keyed: another worksite or another day starts afresh. */}
          <RollCall key={`${worksite.id}:${today}`} accountId={accountId} worksite={worksite} date={today} />
        </Readable>
      ) : (
        <Card style={styles.card}>
          <AppText variant="title">{t('attendance.title')}</AppText>
          <AppText variant="muted">{t('attendance.chooseWorksite')}</AppText>
        </Card>
      )}
    </Screen>
  );
}

/**
 * The day is read under `timesheet:read` on the worksite — the route's right.
 * Without it nothing is asked: who marks without reading would only meet a 403.
 */
function Readable({ worksiteId, children }: { worksiteId: string; children: ReactNode }) {
  const { t } = useI18n();
  const access = useAccessKnown();
  const reads = usePermission(Permission.TIMESHEET_READ, worksiteId);
  // The rights still read, or not read: never « not allowed », which one who has the right would see a moment.
  if (access.state !== 'known') {
    return (
      <Card style={styles.card}>
        <AppText variant="title">{t('attendance.title')}</AppText>
        <RightsPending access={access} loading="attendance.loadingRights" failed="attendance.rightsFailed" />
      </Card>
    );
  }
  return reads ? (
    <>{children}</>
  ) : (
    <Card style={styles.card}>
      <AppText variant="title">{t('attendance.title')}</AppText>
      <AppText variant="muted">{t('attendance.notReadable')}</AppText>
    </Card>
  );
}

function RollCall({ accountId, worksite, date }: { accountId: string; worksite: KeptWorksite; date: string }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const online = useOnline();
  const room = useTextRoom();
  const queries = useQueryClient();
  const day = useAttendanceDay(accountId, worksite.id, date);
  const queue = useAttendanceQueue();
  const correct = useCorrectAttendance(accountId, worksite.id, date);
  const validate = useValidateDay(accountId, worksite.id, date);
  const canRecord = usePermission(Permission.TIMESHEET_RECORD, worksite.id);
  const canManage = usePermission(Permission.TIMESHEET_MANAGE, worksite.id);
  const canCorrect = usePermission(Permission.TIMESHEET_CORRECT, worksite.id);
  // Read ahead, only for whoever validates: the validation never waits for it (docs/31).
  const where = useRollCallPosition(canManage);

  const [confirming, setConfirming] = useState(false);
  // Whose leave is about to be taken off: asked on the row — a window of the system would outlive the screen, and the session, with the name on it.
  // `to`: what the tap would make of it — present, no reason, or another one.
  const [asking, setAsking] = useState<{ workerId: string; to: 'present' | IDayAbsence | null } | null>(null);
  // The leaves set here since this screen was opened: whoever set one changes it without being asked. Left, they are like any other.
  const [setHere, setSetHere] = useState<Readonly<Record<string, IDayAbsence | null>>>({});
  const focused = useIsFocused();
  if (!focused && Object.keys(setHere).length > 0) {
    setSetHere({});
  }
  const [askedAll, setAskedAll] = useState(false);
  // A message key, said at display: a change of language says it again.
  const [dayError, setDayError] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState<Entry | null>(null);
  const [doubt, setDoubt] = useState<Doubt | null>(null);

  // Hidden, a question is over: it never opens again by itself, once the day, the right or the leave is back.
  if (asking !== null && day.isError) {
    setAsking(null);
  }

  if (day.isPending) {
    return <AppText variant="muted">{t('attendance.loadingDay')}</AppText>;
  }
  // Settled only by the API's own answer since — never by the phone's copy. Nothing is changed on the day meanwhile.
  const unread = doubt !== null && (day.data?.keptAt !== null || day.dataUpdatedAt === doubt.readAt);
  // In doubt, a reading that gets no answer either leaves the day on screen, its « perhaps » and the reason typed; a refusal does not.
  if (day.isError && !(unread && day.data && perhapsDone(day.error))) {
    return (
      <Card style={styles.card}>
        <AppText>{t(readError(day.error))}</AppText>
        <Button onPress={() => void day.refetch()}>{t('attendance.retry')}</Button>
        {/* The day unknown, yesterday kept: still a gesture, said as such. */}
        {canRecord ? <LikeYesterday accountId={accountId} worksiteId={worksite.id} date={date} today={null} /> : null}
      </Card>
    );
  }

  const roll = day.data.value;
  const keptAt = day.data.keptAt;
  const locked = roll.validatedAt !== null;
  const corrected = doubt?.what === 'correction' && !unread && roll.entries.find((entry) => entry.workerId === doubt.workerId)?.present === doubt.present;
  // The taps of this day not yet taken by the API: shown over what was last read.
  const queued = (entry: Entry) => queue.taps.find((tap) => tap.worksiteId === worksite.id && tap.date === date && tap.workerId === entry.workerId);
  // A refused tap is not the day: the row shows what the API kept, and why it refused.
  const shown = (entry: Entry): boolean | null => {
    const tapped = queued(entry);
    return tapped && tapped.refused === undefined ? tapped.present : entry.present;
  };
  // Why absent: the tap's when it says, else what the API kept.
  const absenceOf = (entry: Entry): IDayAbsence | null => {
    const tapped = queued(entry);
    return tapped && tapped.refused === undefined && tapped.absence !== undefined ? tapped.absence : (entry.absence ?? null);
  };
  const onLeave = (entry: Entry) => shown(entry) === false && leaveAtStake(absenceOf(entry));
  /** Set by whoever holds the phone, on this screen: the day still says so, and nothing sent since was refused. */
  const ownLeave = (entry: Entry) => queued(entry)?.refused === undefined && sameAbsence(setHere[entry.workerId], absenceOf(entry));
  /** Whether that gesture takes off, or changes, a leave someone else may have set: asked first. */
  const asksFirst = (entry: Entry, to: 'present' | IDayAbsence | null) =>
    !ownLeave(entry) && (to === 'present' ? onLeave(entry) : shown(entry) === false && isLeave(absenceOf(entry)) && !sameAbsence(to, absenceOf(entry)));
  const asked = asking === null || unread || locked || !canRecord ? undefined : roll.entries.find((entry) => entry.workerId === asking.workerId && asksFirst(entry, asking.to));
  if (asking !== null && !asked) {
    setAsking(null);
  }
  /** « Congé payé, Demi-journée »; a whole day is left out on a row, and said in a question. */
  const wordsOf = ({ kind, part }: IDayAbsence, whole = false) =>
    `${t(`attendance.absence.kind.${kind}`)}${whole || part === AbsencePart.HALF ? `, ${t(`attendance.absence.part.${part}`)}` : ''}`;
  const waiting = queue.taps.filter((tap) => tap.worksiteId === worksite.id && tap.date === date && tap.refused === undefined).length;
  const present = roll.entries.filter((entry) => shown(entry) === true).length;
  const untapped = roll.entries.filter((entry) => shown(entry) === null).length;

  // A leave the API holds, changed in any way — another reason or part, taken
  // off, or by « present » on a whole day of it: with the day's version as
  // read, so that a leave set at the office since is never overwritten (409,
  // said on the row). Judged on the day as the API sent it, whatever the
  // phone shows: the API asks it even while the reasons are not shown.
  const versionFor = (entry: Entry, sent: { present: boolean; absence?: IDayAbsence | null }) =>
    leaveChangeNeedsVersion(entry.absence ?? null, sent) && entry.updatedAt ? { expectedUpdatedAt: entry.updatedAt } : {};

  const record = (entry: Entry, present: boolean, taskId?: string) => {
    setAsking(null);
    setSetHere((own) => ({ ...own, [entry.workerId]: null }));
    queue.tap({ worksiteId: worksite.id, date, workerId: entry.workerId, present, ...(taskId === undefined ? {} : { taskId }), ...versionFor(entry, { present }) });
  };

  const tap = (entry: Entry, taskId?: string) => {
    if (locked) {
      setDoubt(null);
      setCorrecting(entry);
      return;
    }
    // Present: the task is left to the API, which takes the worker's only one.
    const next = taskId === undefined ? shown(entry) !== true : true;
    // A whole day of leave would go: asked on the row first, and nothing changes without the answer.
    if (asksFirst(entry, 'present')) {
      setAsking({ workerId: entry.workerId, to: 'present' });
      return;
    }
    record(entry, next, taskId);
  };

  // Under « Absent »: the same reason again takes it off; a part keeps the reason.
  const setAbsence = (entry: Entry, absence: IDayAbsence | null) => {
    setSetHere((own) => ({ ...own, [entry.workerId]: absence }));
    queue.tap({ worksiteId: worksite.id, date, workerId: entry.workerId, present: false, absence, ...versionFor(entry, { present: false, absence }) });
  };

  const choose = (entry: Entry, absence: IDayAbsence | null) => {
    if (asksFirst(entry, absence)) {
      setAsking({ workerId: entry.workerId, to: absence });
      return;
    }
    setAbsence(entry, absence);
  };

  // Whoever is on leave is left as they are: only a tap on their own row takes it off, once asked.
  const toMark = roll.entries.filter((entry) => shown(entry) !== true && !onLeave(entry));
  const leftOnLeave = roll.entries.filter(onLeave).length;
  const everybody = () => {
    setAskedAll(true);
    for (const entry of toMark) {
      queue.tap({ worksiteId: worksite.id, date, workerId: entry.workerId, present: true, ...versionFor(entry, { present: true }) });
    }
  };

  // As it stands when the answer fails: a reading begun before the write may have come during it, and tells nothing of it.
  const readAt = () => queries.getQueryState(attendanceKeys.day(worksite.id, date))?.dataUpdatedAt ?? 0;

  const confirmValidation = async () => {
    setDayError(null);
    setDoubt(null);
    try {
      await validate.mutateAsync(where.atConfirmation());
      setConfirming(false);
    } catch (error) {
      if (perhapsDone(error)) {
        setConfirming(false);
        setDoubt({ what: 'validation', readAt: readAt() });
        await day.refetch();
        return;
      }
      setDayError(attendanceError(error));
    }
  };

  const sendCorrection = async (entry: Entry, body: IRecordAttendance): Promise<string | null> => {
    setDoubt(null);
    try {
      await correct.mutateAsync({ workerId: entry.workerId, body });
      setCorrecting(null);
      return null;
    } catch (error) {
      if (perhapsDone(error)) {
        setDoubt({ what: 'correction', workerId: entry.workerId, name: entry.workerName, present: body.present, readAt: readAt() });
        await day.refetch();
        return null;
      }
      return attendanceError(error);
    }
  };

  return (
    <Card style={styles.card}>
      <View style={styles.between}>
        <View style={room(120)}>
          <AppText variant="title">{t('attendance.title')}</AppText>
          <AppText variant="muted">
            {isolated(worksite.name)} · {dayLabel(date, locale)}
          </AppText>
        </View>
        <View style={{ alignItems: 'flex-end' }} accessibilityLiveRegion="polite">
          <AppText style={{ fontSize: text.xxl, fontWeight: '700', color: colors.success }}>
            {present} / {roll.entries.length}
          </AppText>
          <AppText variant="small">{t('attendance.presentUnder')}</AppText>
        </View>
      </View>

      {!online || keptAt !== null || waiting > 0 ? (
        <View accessibilityLiveRegion="polite" style={[styles.notice, { backgroundColor: colors.signalSubtle }]}>
          <CloudOff size={18} color={colors.signalOnSubtle} />
          <AppText style={{ flex: 1, color: colors.signalOnSubtle }}>
            {[
              online ? null : t('attendance.offline'),
              keptAt === null ? null : keptSaid(t, 'attendance', keptAt, locale),
              waiting > 0 ? t(online ? 'attendance.waiting' : 'attendance.waitingOffline', { count: waiting }) : null,
            ]
              .filter(Boolean)
              .join(' ')}
          </AppText>
        </View>
      ) : null}

      {locked ? (
        <View style={[styles.notice, { backgroundColor: colors.successSubtle }]}>
          <Lock size={18} color={colors.successOnSubtle} />
          <AppText style={{ flex: 1, color: colors.successOnSubtle }}>
            {t('attendance.validated')}{' '}
            {t(!canCorrect ? 'attendance.correctOnlyForeman' : online ? 'attendance.correctByTap' : 'attendance.correctOnline')}
          </AppText>
        </View>
      ) : null}

      {roll.entries.length === 0 ? <AppText variant="muted">{t('attendance.nobody')}</AppText> : null}

      {!locked && !unread && canRecord && roll.entries.length > 0 ? <LikeYesterday accountId={accountId} worksiteId={worksite.id} date={date} today={roll} /> : null}

      {!locked && !unread && canRecord && roll.entries.length > 0 ? (
        <Button onPress={everybody} disabled={toMark.length === 0}>
          {t('attendance.everybody')}
        </Button>
      ) : null}
      {!locked && !unread && canRecord && leftOnLeave > 0 && (askedAll || toMark.length === 0) ? (
        <View accessibilityLiveRegion="polite">
          <AppText variant="muted">{t('attendance.leave.untouched', { count: leftOnLeave })}</AppText>
        </View>
      ) : null}

      {roll.entries.map((entry) => {
        const here = shown(entry);
        const inQueue = queued(entry);
        const said = here === true ? 'present' : here === false ? 'absent' : 'untapped';
        const state = t(`attendance.state.${said}`);
        const editable = !unread && (locked ? canCorrect && online : canRecord);
        const sending = inQueue !== undefined && inQueue.refused === undefined;
        const taskId = (sending ? inQueue.taskId : undefined) ?? entry.taskId;
        const task = entry.tasks.find((candidate) => candidate.id === taskId);
        const absence = ABSENCE_KIND_READY && here === false ? absenceOf(entry) : null;
        // Said whatever the switch: it is what the day is paid on. Present, only half a day of it: a whole one goes with the tap.
        const kept = here === false || (here === true && absenceOf(entry)?.part === AbsencePart.HALF) ? absenceOf(entry) : null;
        const half = kept?.part === AbsencePart.HALF;
        const why =
          kept && ABSENCE_KIND_READY
            ? wordsOf(kept)
            : isLeave(kept)
              ? t(half ? 'attendance.leave.halfDay' : 'attendance.leave.word')
              : null;
        return (
          <View key={entry.workerId} style={{ gap: space.xs }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            <Pressable
              accessibilityRole={editable ? 'button' : undefined}
              accessibilityLabel={`${entry.workerName}, ${state}${why ? `, ${why}` : ''}${sending ? `, ${t('attendance.sending')}` : ''}`}
              accessibilityState={{ selected: here === true, disabled: !editable, busy: sending }}
              disabled={!editable}
              onPress={() => tap(entry)}
              style={[
                styles.row,
                { flex: 1 },
                {
                  borderColor: here === true ? colors.success : colors.border,
                  backgroundColor: here === true ? colors.successSubtle : colors.surfaceRaised,
                  borderStyle: sending ? 'dashed' : 'solid',
                },
              ]}
            >
              <Avatar name={entry.workerName} size="lg" decorative />
              <View style={room(64)}>
                {/* The screen's side, not the name's script: a Latin name in Arabic stays against the avatar.
                    `left` is the start in React Native — swapped under RTL (#616, tester). */}
                <AppText style={{ fontWeight: '700', textAlign: 'left' }}>{entry.workerName}</AppText>
                <AppText variant="muted" style={{ textAlign: 'left' }}>
                  {[entry.qualification, here === true && task ? isolated(task.label) : null, why, sending ? t('attendance.sending') : null].filter(Boolean).join(' · ') || ' '}
                </AppText>
              </View>
              <View
                style={[
                  styles.pill,
                  { backgroundColor: here === true ? colors.success : here === false ? colors.dangerSubtle : colors.surfaceMuted },
                ]}
              >
                <AppText
                  variant="muted"
                  style={{ fontWeight: '700', color: here === true ? colors.fgOnAccent : here === false ? colors.dangerOnSubtle : colors.fgMuted }}
                >
                  {t(`attendance.pill.${said}`)}
                </AppText>
              </View>
            </Pressable>
            {/* The worker's month: opened beside the row, so that it never records anything. */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('attendance.sheetOf', { name: entry.workerName })}
              hitSlop={8}
              onPress={() => router.push({ pathname: '/team/[id]', params: { id: entry.workerId, worksite: worksite.id } })}
              style={styles.sheet}
            >
              <ChevronRight size={22} color={colors.fgMuted} style={{ transform: [{ scaleX: I18nManager.isRTL ? -1 : 1 }] }} />
            </Pressable>
            </View>
            {asked === entry && asking ? (
              <View accessibilityLiveRegion="polite" style={[styles.confirm, { borderColor: colors.borderStrong }]}>
                <AppText style={{ fontWeight: '600' }}>{asking.to !== null && asking.to !== 'present' ? t('attendance.leave.askChange', { absence: wordsOf(asking.to, true) }) : t('attendance.leave.ask')}</AppText>
                {/* Where the reasons are shown, the foreman can set it again. */}
                {ABSENCE_KIND_READY ? null : <AppText variant="muted">{t('attendance.leave.notGivenBack')}</AppText>}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                  <Button style={{ flexGrow: 1 }} onPress={() => setAsking(null)}>
                    {t('attendance.leave.keep')}
                  </Button>
                  <Button style={{ flexGrow: 1 }} onPress={() => (asking.to === 'present' ? record(entry, true) : setAbsence(entry, asking.to))}>
                    {t(asking.to === 'present' || asking.to === null ? 'attendance.leave.remove' : 'attendance.leave.change')}
                  </Button>
                </View>
              </View>
            ) : null}
            {/* Several tasks that day: the foreman says which one the day is costed on. */}
            {here === true && !locked && !unread && canRecord && entry.tasks.length > 1 ? (
              <View style={styles.choices} accessibilityLabel={t('attendance.taskOf', { name: entry.workerName })}>
                {entry.tasks.map((candidate) => (
                  <Chip key={candidate.id} on={candidate.id === taskId} label={candidate.label} onPress={() => tap(entry, candidate.id)} />
                ))}
              </View>
            ) : null}
            {/* Not offered here under « present » (docs/21): a tap on the row would mark them absent. */}
            {ABSENCE_KIND_READY && here === true && half && editable ? <AppText variant="small">{t('attendance.absence.changedOnWeb')}</AppText> : null}
            {/* Why absent: a reason, then a whole day or half of one (docs/21). */}
            {ABSENCE_KIND_READY && here === false && !locked && !unread && canRecord ? (
              <>
              <View style={styles.choices} accessibilityLabel={t('attendance.absence.of', { name: entry.workerName })}>
                {Object.values(AbsenceKind).map((kind) => (
                  <Chip
                    key={kind}
                    on={absence?.kind === kind}
                    label={t(`attendance.absence.kind.${kind}`)}
                    onPress={() => choose(entry, absence?.kind === kind ? null : { kind, part: absence?.part ?? AbsencePart.FULL })}
                  />
                ))}
                {absence
                  ? Object.values(AbsencePart).map((part) => (
                      <Chip key={part} on={absence.part === part} label={t(`attendance.absence.part.${part}`)} onPress={() => choose(entry, { kind: absence.kind, part })} />
                    ))
                  : null}
              </View>
              {/* Under a reason chosen, the same for every name: it says nothing of how this one is paid. */}
              {absence ? <AppText variant="small">{t('attendance.absence.payNote')}</AppText> : null}
              </>
            ) : null}
            {inQueue?.refused ? (
              <View accessibilityLiveRegion="polite">
                <AppText style={{ color: colors.danger }}>{t(inQueue.refused)}</AppText>
              </View>
            ) : null}
          </View>
        );
      })}

      {!locked && !unread && canManage && roll.entries.length > 0 ? (
        !online || waiting > 0 ? (
          <AppText variant="muted">
            {t(!online ? 'attendance.validateOnline' : 'attendance.validateWaits')}
          </AppText>
        ) : confirming ? (
          <View style={[styles.confirm, { borderColor: colors.borderStrong }]}>
            <AppText>
              {untapped > 0 ? `${t('attendance.untappedBecomeAbsent', { count: untapped })} ` : ''}
              {t('attendance.validateFinal')}
            </AppText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              <Button style={{ flexGrow: 1 }} onPress={() => setConfirming(false)} disabled={validate.isPending}>
                {t('attendance.cancel')}
              </Button>
              <Button variant="primary" style={{ flexGrow: 1 }} onPress={() => void confirmValidation()} disabled={validate.isPending}>
                {t('attendance.confirm')}
              </Button>
            </View>
          </View>
        ) : (
          <Button
            variant="primary"
            style={{ minHeight: 52 }}
            onPress={() => {
              // The first time, the system asks here; the reading runs while the confirmation is read.
              where.prepare();
              setConfirming(true);
            }}
          >
            {t('attendance.validate')}
          </Button>
        )
      ) : null}

      {locked && roll.entries.length > 0 ? (
        <View style={[styles.notice, { backgroundColor: colors.successSubtle }]}>
          <CircleCheck size={18} color={colors.successOnSubtle} />
          <AppText style={{ color: colors.successOnSubtle, fontWeight: '600' }}>
            {t('attendance.presentOf', { count: present, total: roll.entries.length })}
          </AppText>
        </View>
      ) : null}

      {dayError ? (
        <View accessibilityLiveRegion="polite">
          <AppText style={{ color: colors.danger }}>{t(dayError)}</AppText>
        </View>
      ) : null}

      {doubt ? (
        <View accessibilityLiveRegion="polite" style={{ gap: space.sm }}>
          <AppText style={unread ? { color: colors.danger } : undefined}>
            {unread
              ? t('attendance.doubt.noAnswer')
              : doubt.what === 'validation'
                ? t(`attendance.doubt.${locked ? 'validated' : 'notValidated'}`)
                : corrected
                  ? t(`attendance.doubt.corrected.${doubt.present ? 'present' : 'absent'}`, { name: isolated(doubt.name) })
                  : t('attendance.doubt.notCorrected')}
          </AppText>
          {unread ? (
            <Button onPress={() => void day.refetch()} disabled={day.isFetching}>
              {t('attendance.doubt.readAgain')}
            </Button>
          ) : null}
        </View>
      ) : null}

      {/* Keyed: each correction starts with an empty reason. Found done once the day is read again, it closes. */}
      {correcting && !corrected ? (
        <CorrectionDialog
          key={correcting.workerId}
          entry={correcting}
          doubt={doubt === null ? null : unread ? 'unread' : 'notDone'}
          reading={day.isFetching}
          onRead={() => void day.refetch()}
          onClose={() => setCorrecting(null)}
          onSend={sendCorrection}
        />
      ) : null}
    </Card>
  );
}

/**
 * A validated day changed by the office: the other state, and why — the
 * reason is kept with the correction. Online only, as the validation. Sent
 * without an answer, it is not sent again before the day is read; the reason
 * typed stays. The screen closes it, once done.
 */
function CorrectionDialog({
  entry,
  doubt,
  reading,
  onRead,
  onClose,
  onSend,
}: {
  entry: Entry;
  doubt: 'unread' | 'notDone' | null;
  reading: boolean;
  onRead: () => void;
  onClose: () => void;
  onSend: (entry: Entry, body: IRecordAttendance) => Promise<string | null>;
}) {
  const { t } = useI18n();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [reason, setReason] = useState('');
  // A message key, as the day's: said at display.
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const target = entry.present !== true;

  const submit = async () => {
    const refused = reasonError(reason);
    if (refused) {
      setError(refused);
      return;
    }
    setSending(true);
    const failed = await onSend(entry, { present: target, reason: reason.trim() });
    setSending(false);
    setError(failed);
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      {/* From the top, and scrolled: the keyboard takes the bottom, where the buttons of a centred window would be. */}
      <ScrollView {...FORM_SCROLL} style={{ backgroundColor: colors.scrim }} contentContainerStyle={[styles.scrim, { paddingTop: space.lg + insets.top, paddingBottom: space.lg + insets.bottom }]}>
        <Card style={styles.card}>
          <AppText variant="title">{t('attendance.correction.title')}</AppText>
          <AppText>{t(target ? 'attendance.correction.markPresent' : 'attendance.correction.markAbsent', { name: isolated(entry.workerName) })}</AppText>
          <TextInput
            value={reason}
            onChangeText={(value) => {
              setReason(value);
              setError(null);
            }}
            maxLength={MAX_REASON}
            multiline
            placeholder={t('attendance.correction.reasonPlaceholder')}
            placeholderTextColor={colors.fgSubtle}
            accessibilityLabel={t('attendance.correction.reasonLabel')}
            style={[styles.input, { color: colors.fg, borderColor: colors.borderStrong }]}
          />
          {error || doubt ? (
            <View accessibilityLiveRegion="polite">
              <AppText style={{ color: colors.danger }}>{error ? t(error, { max: MAX_REASON }) : t(`attendance.doubt.${doubt === 'unread' ? 'noAnswer' : 'notCorrected'}`)}</AppText>
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            <Button style={{ flexGrow: 1 }} onPress={onClose} disabled={sending}>
              {t('attendance.cancel')}
            </Button>
            {doubt === 'unread' ? (
              <Button variant="primary" style={{ flexGrow: 1 }} onPress={onRead} disabled={reading}>
                {t('attendance.doubt.readAgain')}
              </Button>
            ) : (
              <Button variant="primary" style={{ flexGrow: 1 }} onPress={() => void submit()} disabled={sending}>
                {t('attendance.correction.send')}
              </Button>
            )}
          </View>
        </Card>
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  card: { padding: space.lg, gap: space.md },
  between: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: space.md },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  // Wraps: on a narrow phone, or with a larger text, the state goes under the name — never over it.
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.surface, borderWidth: 2 },
  pill: { marginStart: 'auto', minHeight: 32, paddingVertical: space.xs, paddingHorizontal: space.md, borderRadius: radius.pill, justifyContent: 'center' },
  notice: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.control },
  confirm: { gap: space.md, padding: space.md, borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth },
  scrim: { flexGrow: 1, paddingHorizontal: space.lg },
  input: { minHeight: 88, borderWidth: 1, borderRadius: radius.control, padding: space.md, fontSize: text.md, textAlignVertical: 'top' },
});
