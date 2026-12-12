import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useNotKnown } from '@/features/session/ui/not-known';
import { useWorksites } from '@/features/worksites/queries';
import { NetworkError } from '@/shared/api/http-client';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { formatAmount } from '@/shared/lib/format';
import { worksiteLabels } from '@/shared/lib/same-names';
import { space } from '@/shared/theme/tokens';
import { AppText, Button, Card, Chip, Screen } from '@/shared/ui/kit';
import { useSeesSiteCosts, useSiteCosts } from '../queries';

/** A worksite's name from the API, isolated: it never turns the sentence around it. */
const isolate = (text: string) => `\u2068${text}\u2069`;

/**
 * What the worksite costs, by source, against its budget — read only, online
 * only. To the millime, as the web shows it: rounding a cost is a choice the
 * reader does not see.
 */
export function SiteCostsScreen({ worksiteId }: { worksiteId: string }) {
  const { t, locale } = useI18n();
  const { user } = useSession();
  const sees = useSeesSiteCosts()(worksiteId);
  const read = useSiteCosts(user?.id ?? '', worksiteId, sees);
  const notKnown = useNotKnown();
  if (notKnown) {
    return notKnown;
  }
  if (!sees) {
    return (
      <Screen>
        <AppText>{t('siteCosts.noAccess')}</AppText>
      </Screen>
    );
  }
  const amount = (value: number | null) => (value === null ? '—' : formatAmount(value, locale));
  const costs = read.data;
  return (
    <Screen>
      <AppText variant="title">{t('siteCosts.title')}</AppText>
      {!costs ? (
        <View style={{ gap: space.sm }}>
          <AppText variant="muted">{t(read.error instanceof NetworkError ? 'siteCosts.onlineOnly' : read.isError ? 'siteCosts.failed' : 'siteCosts.loading')}</AppText>
          {read.isError && <Button onPress={() => void read.refetch()}>{t('worksites.retry')}</Button>}
        </View>
      ) : (
        <Card style={styles.card}>
          {(
            [
              ['siteCosts.labor', costs.laborCost],
              ['siteCosts.expenses', costs.expensesCost, 'siteCosts.expensesHelp'],
              ['siteCosts.equipment', costs.equipmentCost],
              ['siteCosts.purchases', costs.purchasesCost],
            ] as const
          ).map(([label, value, help]) => (
            <View key={label}>
              <View style={styles.row}>
                <AppText variant="muted" style={{ flexShrink: 1 }}>
                  {t(label)}
                </AppText>
                <AppText>{amount(value)}</AppText>
              </View>
              {help && <AppText variant="small">{t(help)}</AppText>}
            </View>
          ))}
          <View style={styles.row}>
            <AppText style={{ fontWeight: '700' }}>{t('siteCosts.actual')}</AppText>
            <AppText style={{ fontWeight: '700' }}>{amount(costs.actualCost)}</AppText>
          </View>
          <View style={styles.row}>
            <AppText variant="muted">{t('siteCosts.budget')}</AppText>
            <AppText>{amount(costs.totalBudget)}</AppText>
          </View>
          {costs.variance !== null && (
            <View style={styles.row}>
              <AppText variant="muted">{t('siteCosts.variance')}</AppText>
              <AppText>{amount(costs.variance)}</AppText>
            </View>
          )}
          {costs.unratedDays > 0 && <AppText variant="muted">{t('siteCosts.unratedDays', { count: costs.unratedDays })}</AppText>}
          {costs.unpricedAssignments > 0 && <AppText variant="muted">{t('siteCosts.unpricedAssignments', { count: costs.unpricedAssignments })}</AppText>}
        </Card>
      )}
    </Screen>
  );
}

/** From the menu: on a worksite where the account reads both the worksite and its budget — straight on it when there is one. */
export function SiteCostsPicker() {
  const { t } = useI18n();
  const { user } = useSession();
  const sees = useSeesSiteCosts();
  const list = useWorksites(user?.id ?? '');
  const worksites = (list.data?.value ?? []).filter((worksite) => sees(worksite.id));
  const [chosen, setChosen] = useState<string | null>(null);
  const notKnown = useNotKnown(list);
  if (notKnown) {
    return notKnown;
  }
  const worksiteId = chosen ?? (worksites.length === 1 ? worksites[0]!.id : null);
  if (worksiteId) {
    return <SiteCostsScreen key={worksiteId} worksiteId={worksiteId} />;
  }
  return (
    <Screen>
      <AppText>{t(worksites.length === 0 ? 'siteCosts.noWorksite' : 'siteCosts.chooseWorksite')}</AppText>
      <View style={styles.chips}>
        {worksites.map((worksite, index) => (
          <Chip key={worksite.id} on={false} label={isolate(worksiteLabels(worksites)[index]!)} onPress={() => setChosen(worksite.id)} />
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.sm },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
