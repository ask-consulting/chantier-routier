import { CONTROL_RESULT_LABELS, ControlResult, Permission } from '@chantia/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatDay, siteTime } from '@/features/journal/model/day';
import { useSession } from '@/features/session/session-provider';
import { usePermission } from '@/features/session/use-permission';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { space } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Badge, Button, Card, ProgressBar, Screen } from '@/shared/ui/kit';
import { fetchWorksitePlan, recordTaskProgress, worksiteKeys } from '../api';
import { progressError, progressLines, stepped, type ProgressLine } from '../model/progress';
import { ControlForm } from './control-form';

const STEP = 10;

/**
 * The progress of a worksite's lowest lines, entered by whoever records it
 * there — online only: the value sent is the one shown, and a value entered
 * meanwhile elsewhere is read again before anything is changed. A line whose
 * progress comes from its quantities is shown, never entered.
 */
export function ProgressScreen({ worksiteId }: { worksiteId: string }) {
  const { t } = useI18n();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const online = useOnline();
  const records = usePermission(Permission.PROGRESS_RECORD, worksiteId);
  const queryClient = useQueryClient();
  const plan = useQuery({
    queryKey: worksiteKeys.plan(accountId, worksiteId),
    queryFn: () => fetchWorksitePlan(worksiteId),
    enabled: Boolean(accountId) && records,
    networkMode: 'online',
    gcTime: 60_000,
  });
  const [said, setSaid] = useState<string | null>(null);

  if (!records) {
    return (
      <Screen>
        <AppText variant="muted">{t('progress.notAllowed')}</AppText>
      </Screen>
    );
  }
  if (!online) {
    return (
      <Screen>
        <AppText variant="muted">{t('progress.offline')}</AppText>
      </Screen>
    );
  }
  if (plan.isPending) {
    return (
      <Screen>
        <AppText variant="muted">{t('progress.loading')}</AppText>
      </Screen>
    );
  }
  if (plan.isError) {
    return (
      <Screen>
        <AppText variant="muted">{t('progress.failed')}</AppText>
        <Button onPress={() => void plan.refetch()}>{t('worksites.retry')}</Button>
      </Screen>
    );
  }
  const lines = progressLines(plan.data.tasks);
  const settled = (key: string) => {
    setSaid(key);
    // Read again in every case: saved, it shows; refused, the next try starts from what is there.
    void queryClient.invalidateQueries({ queryKey: worksiteKeys.plan(accountId, worksiteId) });
    void queryClient.invalidateQueries({ queryKey: worksiteKeys.one(accountId, worksiteId) });
    void queryClient.invalidateQueries({ queryKey: worksiteKeys.list(accountId) });
  };
  return (
    <Screen>
      {said && <AppText>{t(said)}</AppText>}
      {lines.length === 0 ? <AppText variant="muted">{t('progress.noPlan')}</AppText> : null}
      {lines.map((line) => (
        // Keyed by what was read: read again, the line starts from it.
        <Line key={`${line.id}-${line.progress}-${line.lastCheck?.checkedAt ?? ''}`} worksiteId={worksiteId} line={line} onSettled={settled} />
      ))}
    </Screen>
  );
}

function Line({ worksiteId, line, onSettled }: { worksiteId: string; line: ProgressLine; onSettled: (key: string) => void }) {
  const { t } = useI18n();
  const [checking, setChecking] = useState(false);
  const colors = useColors();
  const [value, setValue] = useState(line.progress);
  const [busy, setBusy] = useState(false);
  const changed = value !== line.progress;

  async function save() {
    setBusy(true);
    try {
      await recordTaskProgress(line.id, value);
      onSettled('progress.saved');
    } catch (error) {
      onSettled(`progress.errors.${progressError(error)}`);
    } finally {
      setBusy(false);
    }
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
        <AppText variant="small">{t('progress.fromQuantities')}</AppText>
      ) : line.isControl ? (
        // A control's progress follows its result: refused, the API sets it back to 0 % (and refuses a PATCH).
        <AppText variant="small">{t('progress.fromCheck')}</AppText>
      ) : (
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
      {line.isControl && <LastCheck line={line} />}
      {line.isControl &&
        (checking ? (
          <ControlForm
            worksiteId={worksiteId}
            taskId={line.id}
            onSettled={(key, done) => {
              if (done) {
                setChecking(false);
              }
              onSettled(key);
            }}
          />
        ) : (
          <Button onPress={() => setChecking(true)}>{t('controls.check')}</Button>
        ))}
      {changed && (
        <View style={styles.row}>
          <Button variant="primary" onPress={() => void save()} disabled={busy}>
            {t('progress.save', { value })}
          </Button>
          <Button onPress={() => setValue(line.progress)} disabled={busy}>
            {t('progress.cancel')}
          </Button>
        </View>
      )}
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
  return (
    <View style={{ gap: 2 }}>
      <AppText style={refused ? { color: colors.danger, fontWeight: '600' } : { fontWeight: '600' }}>
        {t('controls.last', {
          result: CONTROL_RESULT_LABELS[check.result][locale],
          day: formatDay(check.checkedAt.slice(0, 10), locale),
          time: siteTime(check.checkedAt, locale),
          name: check.checkedByLabel,
        })}
      </AppText>
      {check.comment ? <AppText variant="small">{check.comment}</AppText> : null}
      <AppText variant="small">{t('controls.photos', { count: check.photoCount })}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
});
