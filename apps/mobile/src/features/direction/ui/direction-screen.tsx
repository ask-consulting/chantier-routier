import { byRisk, partialTotal, Permission, spentShare } from '@chantia/shared';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { dayLabel } from '@/features/activity/model/activity-text';
import { useSession } from '@/features/session/session-provider';
import { useNotKnown } from '@/features/session/ui/not-known';
import { useAllows } from '@/features/session/use-permission';
import { NetworkError } from '@/shared/api/http-client';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { space } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Badge, Button, Card, Screen } from '@/shared/ui/kit';
import { isLate, type DirectionRow } from '../model';
import { useDirection } from '../queries';

/** A worksite's name from the API, isolated: it never turns the sentence around it. */
const isolate = (text: string) => `\u2068${text}\u2069`;

/**
 * The direction's view (docs/20 §4), as the web's: the worksites in progress
 * whose budget the reader sees, the most at risk first, their totals on top —
 * read only, online only.
 */
export function DirectionScreen() {
  const { t, formatAmount } = useI18n();
  const { user } = useSession();
  const allows = useAllows();
  const { allowed, online, read, rows } = useDirection(user?.id ?? '');
  const notKnown = useNotKnown();
  if (notKnown) {
    return notKnown;
  }
  if (!allowed || rows?.length === 0) {
    return (
      <Screen>
        <AppText variant="title">{t('direction.emptyTitle')}</AppText>
        <AppText variant="muted">{t('direction.emptyDescription')}</AppText>
      </Screen>
    );
  }
  if (!rows) {
    const offline = !online || read.error instanceof NetworkError;
    return (
      <Screen>
        <AppText variant="muted">{t(offline ? 'direction.onlineOnly' : read.isError ? 'direction.loadError' : 'direction.loading')}</AppText>
        {online && read.isError && <Button onPress={() => void read.refetch()}>{t('worksites.retry')}</Button>}
      </Screen>
    );
  }
  /** Said for what it holds: « on 2 worksites of 3 » when some have none. */
  const total = (label: string, part: ReturnType<typeof partialTotal>) => (
    <Line
      label={label}
      value={part.sum === null ? '—' : formatAmount(part.sum)}
      note={part.sum !== null && part.counted < part.of ? t('direction.totalOn', { count: part.counted, of: part.of }) : undefined}
      strong
    />
  );
  return (
    <Screen>
      <Card style={styles.card}>
        <AppText variant="title">{t('direction.total')}</AppText>
        <AppText variant="muted">{t('direction.scope', { count: rows.length })}</AppText>
        {total(t('direction.budget'), partialTotal(rows.map((row) => row.budget)))}
        <Line label={t('direction.costToDate')} value={formatAmount(rows.reduce((sum, row) => sum + row.costToDate, 0))} strong />
        {total(t('direction.expectedMargin'), partialTotal(rows.map((row) => row.expectedMargin)))}
      </Card>
      {byRisk(rows).map((row) => (
        <Worksite key={row.worksiteId} row={row} opens={allows(Permission.WORKSITE_READ, row.worksiteId)} />
      ))}
    </Screen>
  );
}

function Worksite({ row, opens }: { row: DirectionRow; opens: boolean }) {
  const { t, locale, formatAmount } = useI18n();
  const colors = useColors();
  const share = spentShare(row.costToDate, row.budget);
  return (
    <Card style={styles.card}>
      <AppText variant="title">{isolate(row.name)}</AppText>
      {(row.risk !== null || row.alertCount > 0) && (
        <View style={styles.wrap}>
          {row.risk !== null && <Badge tone={row.risk === 'late' ? 'signal' : 'danger'}>{t(`direction.risk.${row.risk}`)}</Badge>}
          {row.alertCount > 0 && <AppText variant="small">{t('direction.alertCount', { count: row.alertCount })}</AppText>}
        </View>
      )}
      <Line label={t('direction.budget')} value={row.budget === null ? t('direction.noBudget') : formatAmount(row.budget)} />
      <Line label={t('direction.costToDate')} value={formatAmount(row.costToDate)} note={share === null ? undefined : t('direction.share', { share })} />
      <Line label={t('direction.progress')} value={t('direction.percent', { value: row.progress })} />
      <Line label={t('direction.expectedMargin')} value={row.expectedMargin === null ? '—' : formatAmount(row.expectedMargin)} />
      <Line label={t('direction.end')} value={row.plannedEnd === null ? '—' : dayLabel(row.plannedEnd, locale)} />
      {row.forecastEnd !== null && (
        <AppText variant="small" style={isLate(row) ? { color: colors.danger, fontWeight: '600' } : undefined}>
          {t('direction.forecast', { date: dayLabel(row.forecastEnd, locale) })}
        </AppText>
      )}
      {opens && (
        <Button accessibilityLabel={t('direction.openNamed', { name: isolate(row.name) })} onPress={() => router.push(`/worksites/${row.worksiteId}`)}>
          {t('direction.open')}
        </Button>
      )}
    </Card>
  );
}

function Line({ label, value, note, strong = false }: { label: string; value: string; note?: string; strong?: boolean }) {
  const weight = strong ? { fontWeight: '700' as const } : undefined;
  return (
    <View style={styles.line}>
      <AppText variant="muted">{label}</AppText>
      <View style={styles.value}>
        <AppText style={weight}>{value}</AppText>
        {note !== undefined && <AppText variant="small">{note}</AppText>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  line: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.sm },
  value: { alignItems: 'flex-end', flexShrink: 1 },
});
