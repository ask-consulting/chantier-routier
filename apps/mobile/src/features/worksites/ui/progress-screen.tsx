import { CONTROL_RESULT_LABELS, ControlResult, Permission, siteToday, type ICompletionEvent, type Locale } from '@chantia/shared';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { formatDay, siteTime } from '@/features/journal/model/day';
import { doneOverPlanned } from '@/features/planning/model/planning';
import { planningKey, usePlanning } from '@/features/planning/queries';
import { useSession } from '@/features/session/session-provider';
import { RightsPending } from '@/features/session/rights-pending';
import { useAccessKnown, usePermission } from '@/features/session/use-permission';
import { CONSUMPTION_READY } from '@/features/consumptions/ready';
import { useOneEntry } from '@/shared/lib/use-one-entry';
import { useKeptWords } from '@/shared/offline/not-kept';
import { NetworkError } from '@/shared/api/http-client';
import { useOnline } from '@/shared/api/online';
import { STORAGE_FULL_NOTE } from '@/shared/api/storage-full';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { space } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Badge, Button, Card, ProgressBar, Screen } from '@/shared/ui/kit';
import { recordTaskProgress, worksiteKeys } from '../api';
import { useCompletions } from '../queries';
import { progressError, progressLines, stepped, type ProgressLine } from '../model/progress';
import { DONE_READY } from '../done-ready';
import { useControlQueue } from '../offline/control-queue-provider';
import { useDoneQueue } from '../offline/done-queue-provider';
import { ControlForm } from './control-form';
import { ReopenDone } from './reopen-done';
import { useQuantitiesWaiting } from '@/features/quantities/offline/queue-provider';

const STEP = 10;

/**
 * The progress of a worksite's lowest lines, entered by whoever records it
 * there — online only: the value sent is the one shown, and a value entered
 * meanwhile elsewhere is read again before anything is changed. A line whose
 * progress comes from its quantities is shown, never entered.
 *
 * Without network, the planning kept for the planning screen (docs/24 §4) —
 * one copy for both: its controls can still be made, kept in their queue.
 */
export function ProgressScreen({ worksiteId }: { worksiteId: string }) {
  const { t, locale } = useI18n();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const online = useOnline();
  const access = useAccessKnown();
  const records = usePermission(Permission.PROGRESS_RECORD, worksiteId);
  const queryClient = useQueryClient();
  const plan = usePlanning(accountId, worksiteId, records);
  // Back online after a read that failed for want of network: read again.
  const failedOffline = plan.error instanceof NetworkError;
  const { refetch } = plan;
  useEffect(() => {
    if (online && failedOffline) {
      void refetch();
    }
  }, [online, failedOffline, refetch]);
  /** What became of the last gesture, said on the line it was made on. */
  const [said, setSaid] = useState<{ line: string; key: string } | null>(null);
  const words = useKeptWords('controls');
  const saidWords = said && t(said.key === 'controls.kept' ? words(said.key) : said.key);
  // Read aloud from here, once for each gesture: the line is drawn anew when the plan read since has its new progress.
  useEffect(() => {
    if (saidWords) {
      AccessibilityInfo.announceForAccessibility(saidWords);
    }
  }, [said, saidWords]);

  if (access.state !== 'known') {
    return (
      <Screen>
        <RightsPending access={access} loading="progress.loading" failed="progress.failed" />
      </Screen>
    );
  }
  if (!records) {
    return (
      <Screen>
        <AppText variant="muted">{t('progress.notAllowed')}</AppText>
      </Screen>
    );
  }
  // Offline and nothing kept on the phone: nothing to show but the checks waiting.
  if (!plan.data && failedOffline) {
    return (
      <Screen>
        <AppText variant="muted">{t('progress.offline')}</AppText>
        <WaitingChecks worksiteId={worksiteId} />
      </Screen>
    );
  }
  if (!plan.data) {
    return plan.isError ? (
      <Screen>
        <AppText variant="muted">{t('progress.failed')}</AppText>
        <Button onPress={() => void plan.refetch()}>{t('worksites.retry')}</Button>
      </Screen>
    ) : (
      <Screen>
        <AppText variant="muted">{t('progress.loading')}</AppText>
      </Screen>
    );
  }
  const lines = progressLines(plan.data.value.lines);
  const keptAt = plan.data.keptAt;
  const readAgain = async () => (await refetch()).data?.keptAt === null;
  const settled = (line: string, key: string) => {
    setSaid({ line, key });
    // Read again in every case: saved, it shows; refused, the next try starts from what is there.
    void queryClient.invalidateQueries({ queryKey: planningKey(accountId, worksiteId) });
    void queryClient.invalidateQueries({ queryKey: worksiteKeys.one(accountId, worksiteId) });
    void queryClient.invalidateQueries({ queryKey: worksiteKeys.list(accountId) });
  };
  return (
    <Screen edges={['bottom']}>
      {/* Its line gone from the plan read since: still said. */}
      {said && !lines.some((line) => line.id === said.line) && <AppText>{saidWords}</AppText>}
      {keptAt !== null && <AppText variant="muted">{t('progress.keptAt', { day: formatDay(siteToday(new Date(keptAt)), locale), time: siteTime(new Date(keptAt).toISOString(), locale) })}</AppText>}
      {!online && <AppText variant="muted">{t('progress.offlineChecks')}</AppText>}
      <WaitingChecks worksiteId={worksiteId} />
      {lines.length === 0 ? <AppText variant="muted">{t('progress.noPlan')}</AppText> : null}
      {lines.map((line) => (
        // Keyed by what was read: read again, the line starts from it.
        <Line key={`${line.id}-${line.progress}-${line.lastCheck?.checkedAt ?? ''}-${line.completionId ?? ''}`} worksiteId={worksiteId} line={line} online={online} said={said?.line === line.id ? saidWords : null} reopen={{ fresh: keptAt === null, readAgain, onSettled: (key) => settled(line.id, key) }} onSettled={(key) => settled(line.id, key)} onSaid={(key) => setSaid(key === null ? null : { line: line.id, key })} />
      ))}
    </Screen>
  );
}

function Line({
  worksiteId,
  line,
  online,
  said,
  reopen,
  onSettled,
  onSaid,
}: {
  worksiteId: string;
  line: ProgressLine;
  online: boolean;
  said: string | null;
  reopen: Reopening;
  onSettled: (key: string) => void;
  onSaid: (key: string | null) => void;
}) {
  const { t } = useI18n();
  const [checking, setChecking] = useState(false);
  const enters = usePermission(Permission.QUANTITY_RECORD, worksiteId);
  const waiting = useQuantitiesWaiting()(line.id);
  const consumes = usePermission(Permission.CONSUMPTION_RECORD, worksiteId);
  const colors = useColors();
  const [value, setValue] = useState(line.progress);
  const { busy, once } = useOneEntry();
  const changed = value !== line.progress;

  async function save() {
    onSaid(null);
    await once(async () => {
      try {
        // The value read with it: changed meanwhile elsewhere, nothing is written over it (409).
        await recordTaskProgress(line.id, value, line.progress);
        onSettled('progress.saved');
      } catch (error) {
        onSettled(`progress.errors.${progressError(error)}`);
      }
    });
  }

  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <AppText style={{ fontWeight: '600', flex: 1 }}>{line.label}</AppText>
        {line.isControl ? <Badge tone="signal">{t('worksites.detail.control')}</Badge> : null}
      </View>
      <AppText>{`${value} %`}</AppText>
      <ProgressBar value={value} color={value >= 100 ? colors.success : colors.primary} />
      {line.fromQuantities ? (
        <>
          {line.measure || waiting > 0 ? (
            <AppText>
              {[line.measure ? t('planning.measured', { figures: doneOverPlanned(line.measure, line.measure.unit) }) : null, waiting > 0 ? t('planning.waiting', { count: waiting }) : null].filter(Boolean).join(' · ')}
            </AppText>
          ) : null}
          <AppText variant="small">{t('progress.fromQuantities')}</AppText>
          {enters && (
            <Button onPress={() => router.push({ pathname: '/quantities', params: { worksite: worksiteId, task: line.id, label: line.label } })}>
              {t('quantities.enter')}
            </Button>
          )}
        </>
      ) : DONE_READY && line.progressBy === 'done' ? (
        <DoneBox worksiteId={worksiteId} line={line} online={online} reopen={reopen} />
      ) : DONE_READY && line.progressBy === 'requalify' ? (
        // Requalified by marking it done, or by quantities on the web (docs/27, « La reprise »).
        <>
          <AppText variant="small">{t('progress.requalify')}</AppText>
          <DoneBox worksiteId={worksiteId} line={line} online={online} reopen={reopen} />
        </>
      ) : line.isControl ? (
        // A control's progress follows its result: refused, the API sets it back to 0 % (and refuses a PATCH).
        <AppText variant="small">{t('progress.fromCheck')}</AppText>
      ) : !online || (DONE_READY && line.progressBy !== undefined) ? null : (
        <View style={styles.row}>
          <Button onPress={() => setValue(stepped(value, -STEP))} disabled={busy || value === 0}>
            {t('progress.less', { step: STEP })}
          </Button>
          <Button onPress={() => setValue(stepped(value, STEP))} disabled={busy || value === 100}>
            {t('progress.more', { step: STEP })}
          </Button>
          <Button onPress={() => setValue(100)} disabled={busy || value === 100}>
            {t('progress.done')}
          </Button>
        </View>
      )}
      {/* What the task used: kept on the phone, sent from there (docs/25), once the API has the routes. */}
      {CONSUMPTION_READY && consumes && (
        <Button
          accessibilityLabel={t('consumptions.enterNamed', { task: line.label })}
          onPress={() => router.push({ pathname: '/consumption', params: { worksite: worksiteId, task: line.id, label: line.label } })}
        >
          {t('consumptions.enter')}
        </Button>
      )}
      {line.isControl && <LastCheck line={line} />}
      {line.isControl &&
        (checking ? (
          <ControlForm
            worksiteId={worksiteId}
            taskId={line.id}
            taskLabel={line.label}
            onSettled={(key, done) => {
              if (done) {
                setChecking(false);
              }
              // Kept, not yet sent: the queue reads the plan again once the API has it.
              onSaid(key);
            }}
          />
        ) : (
          <Button onPress={() => setChecking(true)}>{t('controls.check')}</Button>
        ))}
      {changed && online && (
        <View style={styles.row}>
          <Button variant="primary" onPress={() => void save()} disabled={busy}>
            {t('progress.save', { value })}
          </Button>
          <Button onPress={() => setValue(line.progress)} disabled={busy}>
            {t('progress.cancel')}
          </Button>
        </View>
      )}
      {said && <AppText>{said}</AppText>}
    </Card>
  );
}

/** A name inside a sentence shown: isolated, so a Latin name keeps its place in an Arabic one. */
const isolated = (name: string) => `\u2068${name}\u2069`;

/** What reopening a line needs from the screen: whether the plan shown is the API's, how to read it again, and what to say after. */
type Reopening = { fresh: boolean; readAgain: () => Promise<boolean>; onSettled: (key: string) => void };

/** The box « faite », and its history once it has one. */
function DoneBox({ worksiteId, line, online, reopen }: { worksiteId: string; line: ProgressLine; online: boolean; reopen: Reopening }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const latest = line.completionId ?? null;
  return (
    <>
      <DoneState worksiteId={worksiteId} line={line} online={online} reopen={reopen} />
      {latest !== null && (
        <Button accessibilityLabel={t('progress.historyNamed', { task: line.label })} accessibilityState={{ expanded: open }} onPress={() => setOpen((was) => !was)}>
          {t('progress.history')}
        </Button>
      )}
      {open && latest !== null && <History taskId={line.id} latest={latest} online={online} />}
    </>
  );
}

/** Who did it and when. No name sent — an outside account is told none — is not `null`, a percentage taken over. */
function eventSaid(event: ICompletionEvent, t: ReturnType<typeof useI18n>['t'], locale: Locale): string {
  const when = { day: formatDay(siteToday(new Date(event.at)), locale), time: siteTime(event.at, locale) };
  const done = event.kind === 'done';
  if (event.byLabel === undefined) {
    return t(done ? 'progress.eventDoneUnnamed' : 'progress.eventReopenedUnnamed', when);
  }
  return t(done ? 'progress.eventDone' : 'progress.eventReopened', { ...when, name: isolated(event.byLabel ?? t('progress.takenOver')) });
}

/**
 * Each time the box was marked or reopened, the most recent first, with the
 * reason of a reopening — read online, when asked, never kept on the phone.
 */
function History({ taskId, latest, online }: { taskId: string; latest: string; online: boolean }) {
  const { t, locale } = useI18n();
  const { user } = useSession();
  const events = useCompletions(user?.id ?? '', taskId, latest);
  const colors = useColors();
  if (!events.data) {
    const key = events.isError ? 'progress.historyFailed' : online ? 'progress.historyLoading' : 'progress.historyOffline';
    return <AppText variant="small">{t(key)}</AppText>;
  }
  if (events.data.length === 0) {
    return <AppText variant="small">{t('progress.historyEmpty')}</AppText>;
  }
  return (
    <View style={[styles.history, { borderColor: colors.border }]}>
      {events.data.map((event) => (
        <View key={event.id} style={{ gap: 2 }}>
          <AppText variant="small">
            {eventSaid(event, t, locale)}
          </AppText>
          {event.reason ? <AppText variant="muted">{isolated(event.reason)}</AppText> : null}
        </View>
      ))}
    </View>
  );
}

/**
 * The box « faite » of a lowest line (docs/27): marked through the queue,
 * offline as well, with the latest event read. Reopened online only, with a
 * reason, by whoever holds `progress:reopen` on this worksite. Asked before it is sent.
 */
function DoneState({ worksiteId, line, online, reopen }: { worksiteId: string; line: ProgressLine; online: boolean; reopen: Reopening }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const reopens = usePermission(Permission.PROGRESS_REOPEN, worksiteId);
  const queue = useDoneQueue();
  const [asking, setAsking] = useState(false);
  const { busy, once } = useOneEntry();
  const question = useRef<ComponentRef<typeof View>>(null);
  const confirm = t('progress.confirmDone', { task: line.label });
  useEffect(() => {
    if (!asking) {
      return;
    }
    AccessibilityInfo.announceForAccessibility(confirm);
    if (question.current) {
      AccessibilityInfo.sendAccessibilityEvent(question.current, 'focus');
    }
  }, [asking, confirm]);

  if (line.doneAt) {
    const day = formatDay(siteToday(new Date(line.doneAt)), locale);
    // Who, online only; `null`: taken over from a percentage entered before, said in the reader's language.
    const name = line.doneByLabel === undefined ? undefined : line.doneByLabel === null ? t('progress.takenOver') : line.doneByLabel;
    return (
      <>
        <AppText style={{ color: colors.success, fontWeight: '600' }}>{name === undefined ? t('progress.doneOn', { day }) : t('progress.doneOnBy', { day, name: isolated(name) })}</AppText>
        {reopens && <ReopenDone line={line} online={online} {...reopen} />}
      </>
    );
  }
  const waiting = queue.entries.find((entry) => entry.taskId === line.id && entry.refused === undefined);
  if (waiting) {
    return <AppText variant="small">{t('progress.doneWaiting')}</AppText>;
  }
  if (asking) {
    return (
      <View accessibilityRole="alert" style={{ gap: space.sm }}>
        <View ref={question} accessible>
          <AppText>{t('progress.confirmDone', { task: isolated(line.label) })}</AppText>
        </View>
        <View style={styles.row}>
          <Button onPress={() => setAsking(false)}>{t('progress.keep')}</Button>
          <Button
            variant="primary"
            accessibilityLabel={t('progress.markDoneNamed', { task: line.label })}
            disabled={busy}
            onPress={() =>
              void once(async (newKey) => {
                setAsking(false);
                await queue.mark({ key: newKey(), worksiteId, taskId: line.id, taskLabel: line.label, basedOn: line.completionId });
              })
            }
          >
            {t('progress.markDone')}
          </Button>
        </View>
      </View>
    );
  }
  return (
    <Button accessibilityLabel={t('progress.markDoneNamed', { task: line.label })} onPress={() => setAsking(true)}>
      {t('progress.markDone')}
    </Button>
  );
}

/** This worksite's checks still on the phone: waiting to leave, held for a lost photo, or refused. */
function WaitingChecks({ worksiteId }: { worksiteId: string }) {
  const { t, locale } = useI18n();
  const words = useKeptWords('controls');
  const colors = useColors();
  const { checks, dropped, acknowledgeDropped, discard, retry } = useControlQueue();
  const here = checks.filter((check) => check.worksiteId === worksiteId);
  if (here.length === 0 && dropped === 0) {
    return null;
  }
  return (
    <Card style={styles.card}>
      {dropped > 0 && (
        <>
          <AppText>{t('controls.dropped', { count: dropped })}</AppText>
          <Button onPress={acknowledgeDropped}>{t('controls.understood')}</Button>
        </>
      )}
      {here.length > 0 && <AppText variant="title">{t('controls.waiting', { count: here.length })}</AppText>}
      {here.map((check) => (
        <View key={check.key} style={{ gap: 4 }}>
          <AppText>
            {check.taskLabel} · {CONTROL_RESULT_LABELS[check.result][locale]}
          </AppText>
          <AppText variant="small" style={check.refused || check.photoLost ? { color: colors.danger } : undefined}>
            {t(check.refused ?? (check.photoLost ? 'controls.photoLost' : words('controls.keptCheck')))}
          </AppText>
          {/* Never sent without its photos: they are its proof. */}
          {check.refused === STORAGE_FULL_NOTE && <Button onPress={() => retry(check.key)}>{t('storageFull.retry')}</Button>}
          <Button onPress={() => discard(check.key)}>{t('controls.discard')}</Button>
        </View>
      ))}
    </Card>
  );
}

/** The latest check of a control line, as the plan gives it: none yet, or who found what, when. */
function LastCheck({ line }: { line: ProgressLine }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const check = line.lastCheck;
  if (!check) {
    return <AppText variant="small">{t('controls.none')}</AppText>;
  }
  const refused = check.result === ControlResult.REFUSED;
  // The day on the site's clock; from the phone, neither who made it, nor its comment, nor its photos (docs/24 §4).
  const values = { result: CONTROL_RESULT_LABELS[check.result][locale], day: formatDay(siteToday(new Date(check.checkedAt)), locale), time: siteTime(check.checkedAt, locale) };
  return (
    <View style={{ gap: 2 }}>
      <AppText style={refused ? { color: colors.danger, fontWeight: '600' } : { fontWeight: '600' }}>
        {check.checkedByLabel ? t('controls.last', { ...values, name: check.checkedByLabel }) : t('controls.lastKept', values)}
      </AppText>
      {check.comment ? <AppText variant="small">{check.comment}</AppText> : null}
      {check.photoCount !== undefined ? <AppText variant="small">{t('controls.photos', { count: check.photoCount })}</AppText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  history: { gap: space.sm, borderStartWidth: 2, paddingStart: space.sm },
});
