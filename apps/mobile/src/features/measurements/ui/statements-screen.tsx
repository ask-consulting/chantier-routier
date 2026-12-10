import { MeasurementStatus, Permission, type IMeasurementStatement } from '@chantia/shared';
import { router } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';
import { formatDay } from '@/features/journal/model/day';
import { RightsPending } from '@/features/session/rights-pending';
import { useSession } from '@/features/session/session-provider';
import { useAccessKnown, usePermission } from '@/features/session/use-permission';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { space, type Tone } from '@/shared/theme/tokens';
import { AppText, Badge, Button, Card, Screen } from '@/shared/ui/kit';
import { useIsEngineer, useStatements } from '../api';

export const STATUS_TONE: Record<MeasurementStatus, Tone> = {
  [MeasurementStatus.DRAFT]: 'neutral',
  [MeasurementStatus.SUBMITTED]: 'info',
  [MeasurementStatus.SIGNED]: 'success',
};

export function StatementsScreen({ worksiteId }: { worksiteId: string }) {
  const { user } = useSession();
  return user ? <StatementsOf accountId={user.id} worksiteId={worksiteId} /> : null;
}

/** A worksite's statements, latest first: the engineer sees those waiting for them first of all. */
function StatementsOf({ accountId, worksiteId }: { accountId: string; worksiteId: string }) {
  const { t, locale } = useI18n();
  const access = useAccessKnown();
  const reads = usePermission(Permission.MEASUREMENT_READ, worksiteId);
  const online = useOnline();
  const statements = useStatements(accountId, worksiteId, reads);
  // Both read every time: a hook is never skipped.
  const isEngineer = useIsEngineer(accountId);
  const signs = usePermission(Permission.MEASUREMENT_SIGN, worksiteId);
  const engineer = isEngineer && signs;

  if (access.state !== 'known') {
    return (
      <Screen>
        <RightsPending access={access} loading="measurements.loading" failed="measurements.failed" />
      </Screen>
    );
  }
  const said = !reads
    ? 'measurements.notAllowed'
    : !online
      ? 'measurements.online'
      : statements.isError
        ? 'measurements.failed'
        : !statements.data
          ? 'measurements.loading'
          : statements.data.length === 0
            ? 'measurements.none'
            : null;
  return (
    <Screen>
      <AppText variant="title">{t('measurements.title')}</AppText>
      {said !== null ? (
        <>
          <AppText variant="muted">{t(said)}</AppText>
          {reads && online && statements.isError ? <Button onPress={() => void statements.refetch()}>{t('worksites.retry')}</Button> : null}
        </>
      ) : (
        statements.data!.map((statement: IMeasurementStatement) => {
          const period = t('measurements.period', { start: formatDay(statement.periodStart, locale), end: formatDay(statement.periodEnd, locale) });
          const status = t(engineer && statement.status === MeasurementStatus.SUBMITTED ? 'measurements.toSign' : `measurements.status.${statement.status}`);
          const name = t('measurements.number', { number: statement.number });
          return (
            <Pressable
              key={statement.id}
              accessibilityRole="button"
              accessibilityLabel={`${name}, ${period}, ${status}`}
              onPress={() => router.push({ pathname: '/measurement', params: { id: statement.id, worksite: worksiteId } })}
            >
              <Card style={styles.card}>
                <AppText style={{ fontWeight: '600' }}>{name}</AppText>
                <AppText variant="small">{period}</AppText>
                <Badge tone={STATUS_TONE[statement.status]}>{status}</Badge>
              </Card>
            </Pressable>
          );
        })
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ card: { padding: space.lg, gap: space.xs } });
