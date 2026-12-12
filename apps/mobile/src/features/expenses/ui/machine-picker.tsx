import type { IExpenseEquipment } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { StyleSheet, View } from 'react-native';
import { siteDay } from '@/features/attendance/model/attendance';
import { formatDay, siteTime } from '@/features/journal/model/day';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { fromApiOrPhone, type Read } from '@/shared/offline/from-api-or-phone';
import { space } from '@/shared/theme/tokens';
import { AppText, Button, Chip } from '@/shared/ui/kit';
import { expenseKeys, fetchExpenseMachines } from '../api';
import { machineName } from '../model/machine';
import { keepMachines, readMachines } from '../offline/storage';

/**
 * The machines a fuel or repair expense may pay: those on the worksite that
 * day (docs/30 §12.4). Kept on the phone by day — names only, seven days at
 * most — so one is chosen without network too.
 */
export function useExpenseMachines(accountId: string, worksiteId: string | null, on: string) {
  return useQuery({
    queryKey: expenseKeys.machines(accountId, worksiteId ?? '', on),
    queryFn: (): Promise<Read<IExpenseEquipment[]>> =>
      fromApiOrPhone(
        () => fetchExpenseMachines(worksiteId!, on),
        (read) => keepMachines(accountId, worksiteId!, on, read),
        (read) => read,
        () => readMachines(accountId, worksiteId!, on),
      ),
    enabled: Boolean(accountId) && worksiteId !== null,
    networkMode: 'always',
    gcTime: 60_000,
  });
}

/** Optional: none in particular is a choice like the others, and the expense never waits for this list. */
export function MachinePicker({ machines, chosen, onChoose }: { machines: ReturnType<typeof useExpenseMachines>; chosen: string | null; onChoose(id: string | null): void }) {
  const { t, locale } = useI18n();
  const { data } = machines;
  return (
    <>
      <AppText variant="muted">{t('expense.machine')}</AppText>
      {data ? (
        data.value.length === 0 ? (
          <AppText>{t('expense.noMachineThatDay')}</AppText>
        ) : (
          <>
            <View accessibilityRole="radiogroup" accessibilityLabel={t('expense.machine')} style={styles.wrap}>
              <Chip on={chosen === null} label={t('expense.noMachine')} onPress={() => onChoose(null)} />
              {data.value.map((one) => (
                <Chip key={one.id} on={chosen === one.id} label={machineName(one)} onPress={() => onChoose(one.id)} />
              ))}
            </View>
            <AppText variant="small">{t('expense.machineHint')}</AppText>
          </>
        )
      ) : machines.isError ? (
        <View style={{ gap: space.sm }}>
          <AppText>{t('expense.machinesError')}</AppText>
          <Button onPress={() => void machines.refetch()}>{t('expense.teamAgain')}</Button>
        </View>
      ) : (
        <AppText variant="muted">{t('expense.machinesLoading')}</AppText>
      )}
      {data?.keptAt != null && (
        <AppText variant="small">{t('expense.machinesKeptOn', { day: formatDay(siteDay(new Date(data.keptAt)), locale), time: siteTime(new Date(data.keptAt).toISOString(), locale) })}</AppText>
      )}
    </>
  );
}

const styles = StyleSheet.create({ wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm } });
