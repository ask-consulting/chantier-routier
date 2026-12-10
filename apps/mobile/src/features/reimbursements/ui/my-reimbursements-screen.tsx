import type { IMyReimbursements } from '@chantia/shared';
import { StyleSheet, View } from 'react-native';
import { formatDay } from '@/features/journal/model/day';
import { useSession } from '@/features/session/session-provider';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { space } from '@/shared/theme/tokens';
import { AppText, Badge, Button, Card, Screen } from '@/shared/ui/kit';
import { useMyReimbursements } from '../api';

/** A label or a worksite's name inside a line: isolated, first strong. */
const isolate = (text: string) => `\u2068${text}\u2069`;

export function MyReimbursementsScreen() {
  const { user } = useSession();
  return user ? <MyReimbursementsOf accountId={user.id} /> : null;
}

function MyReimbursementsOf({ accountId }: { accountId: string }) {
  const { t } = useI18n();
  const online = useOnline();
  const mine = useMyReimbursements(accountId);
  const said = !online ? 'myReimbursements.online' : mine.isError ? 'myReimbursements.failed' : !mine.data ? 'myReimbursements.loading' : null;
  return (
    <Screen>
      {said !== null ? (
        <>
          <AppText variant="muted">{t(said)}</AppText>
          {online && mine.isError ? <Button onPress={() => void mine.refetch()}>{t('myReimbursements.retry')}</Button> : null}
        </>
      ) : (
        <Mine data={mine.data!} />
      )}
    </Screen>
  );
}

function Mine({ data }: { data: IMyReimbursements }) {
  const { t, locale, formatAmount } = useI18n();
  const day = (date: string) => formatDay(date, locale);
  const nothing = data.ownPocketTotal === 0 && data.reimbursements.length === 0 && (data.advances ?? []).length === 0;
  return (
    <>
      <Card style={styles.card}>
        <AppText variant="small">{t('myReimbursements.owed')}</AppText>
        <AppText variant="heading">{formatAmount(data.owed, 3)}</AppText>
        {data.since !== null ? <AppText variant="muted">{t('myReimbursements.since', { day: day(data.since) })}</AppText> : null}
        {data.owed < 0 ? <AppText variant="muted">{t('myReimbursements.overPaid')}</AppText> : null}
        <AppText variant="small">
          {t('myReimbursements.totals', { spent: formatAmount(data.ownPocketTotal, 3), back: formatAmount(data.reimbursedTotal, 3) })}
        </AppText>
      </Card>
      {nothing ? <AppText variant="muted">{t('myReimbursements.nothing')}</AppText> : null}

      {data.expenses.length > 0 ? (
        <Card style={styles.card}>
          <AppText variant="title">{t('myReimbursements.expenses')}</AppText>
          {data.expenses.map((expense) => (
            <View key={expense.id} style={styles.row}>
              <View style={{ flexShrink: 1 }}>
                <AppText>{expense.label === null ? t('myReimbursements.noLabel') : isolate(expense.label)}</AppText>
                <AppText variant="small">{`${day(expense.spentOn)} · ${isolate(expense.worksiteName)}`}</AppText>
              </View>
              <AppText>{formatAmount(expense.amount, 3)}</AppText>
            </View>
          ))}
          {data.expensesTruncated ? <AppText variant="muted">{t('myReimbursements.truncated')}</AppText> : null}
        </Card>
      ) : null}

      {data.reimbursements.length > 0 ? (
        <Card style={styles.card}>
          <AppText variant="title">{t('myReimbursements.paidBack')}</AppText>
          {data.reimbursements.map((payback) => (
            <View key={payback.id} style={styles.row}>
              <View style={{ flexShrink: 1, gap: space.xs }}>
                <AppText style={payback.cancelled ? styles.cancelled : undefined}>{day(payback.paidOn)}</AppText>
                <AppText variant="small">{t(`myReimbursements.via.${payback.via}`)}</AppText>
                {payback.cancelled ? <Badge tone="neutral">{t('myReimbursements.cancelled')}</Badge> : null}
              </View>
              <AppText style={payback.cancelled ? styles.cancelled : undefined}>{formatAmount(payback.amount, 3)}</AppText>
            </View>
          ))}
        </Card>
      ) : null}

      {data.advances !== null && data.advances.length > 0 ? (
        <Card style={styles.card}>
          <AppText variant="title">{t('myReimbursements.advances')}</AppText>
          {data.advances.map((advance, index) => (
            <View key={`${advance.date}-${index}`} style={styles.row}>
              <View style={{ flexShrink: 1 }}>
                <AppText>{day(advance.date)}</AppText>
                <AppText variant="small">{isolate(advance.worksiteName)}</AppText>
              </View>
              <AppText>{formatAmount(advance.amount, 3)}</AppText>
            </View>
          ))}
        </Card>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.sm },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: space.md, minHeight: 44 },
  cancelled: { textDecorationLine: 'line-through' },
});
