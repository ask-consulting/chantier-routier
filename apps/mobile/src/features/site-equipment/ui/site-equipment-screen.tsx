import { Permission } from '@chantia/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { dayLabel } from '@/features/activity/model/activity-text';
import { siteDay } from '@/features/attendance/model/attendance';
import { EQUIPMENT_DAY_READY } from '@/features/equipment-day/ready';
import { useNotKnown } from '@/features/session/ui/not-known';
import { keptSaid } from '@/features/journal/model/day';
import { useSession } from '@/features/session/session-provider';
import { useAllows } from '@/features/session/use-permission';
import { useWorksites } from '@/features/worksites/queries';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { worksiteLabels } from '@/shared/lib/same-names';
import { dayOf } from '@/shared/lib/site-day';
import { space } from '@/shared/theme/tokens';
import { AppText, Button, Card, Chip, Notice, Screen } from '@/shared/ui/kit';
import { PAGE, PAGES } from '../api';
import { byPeriod, type Period, type SiteMachine } from '../model';
import { useSeesSiteMachines, useSiteMachines } from '../queries';

const PERIODS: Period[] = ['now', 'next', 'past'];

/**
 * The machines on a worksite (docs/02 §3.9), read only: what and when —
 * never what they cost. Assigning stays on the web, under `equipment:manage`.
 */
export function SiteEquipmentScreen({ worksiteId }: { worksiteId: string }) {
  const { t, locale } = useI18n();
  const { user } = useSession();
  const allows = useAllows();
  const sees = useSeesSiteMachines(worksiteId);
  const read = useSiteMachines(user?.id ?? '', worksiteId, sees);
  const notKnown = useNotKnown();
  if (notKnown) {
    return notKnown;
  }
  if (!sees) {
    return (
      <Screen>
        <AppText>{t('siteEquipment.noAccess')}</AppText>
      </Screen>
    );
  }
  const logs = EQUIPMENT_DAY_READY && allows(Permission.EQUIPMENT_LOG, worksiteId);
  const today = siteDay();
  const periods = read.data ? byPeriod(read.data.value.machines, today, dayOf(new Date(), 30)) : null;
  return (
    <Screen>
      <AppText variant="title">{t('siteEquipment.title')}</AppText>
      {read.data?.keptAt != null && <Notice>{keptSaid(t, 'siteEquipment', read.data.keptAt, locale)}</Notice>}
      {read.data?.value.cut && <Notice>{t('siteEquipment.cut', { count: PAGE * PAGES })}</Notice>}
      {logs && <Button onPress={() => router.push({ pathname: '/equipment-day', params: { worksite: worksiteId } })}>{t('equipmentDay.enter')}</Button>}
      {!periods ? (
        <View style={{ gap: space.sm }}>
          <AppText variant="muted">{t(read.isError ? 'siteEquipment.failed' : 'siteEquipment.loading')}</AppText>
          {read.isError && <Button onPress={() => void read.refetch()}>{t('worksites.retry')}</Button>}
        </View>
      ) : PERIODS.every((period) => periods[period].length === 0) ? (
        <AppText variant="muted">{t('siteEquipment.none')}</AppText>
      ) : (
        PERIODS.filter((period) => periods[period].length > 0).map((period) => (
          <View key={period} style={{ gap: space.sm }}>
            <AppText style={{ fontWeight: '700' }}>{t(`siteEquipment.period.${period}`)}</AppText>
            {periods[period].map((machine) => (
              <MachineRow key={machine.id} machine={machine} />
            ))}
          </View>
        ))
      )}
    </Screen>
  );
}

function MachineRow({ machine }: { machine: SiteMachine }) {
  const { t, locale } = useI18n();
  return (
    <Card style={styles.card}>
      <AppText style={{ fontWeight: '700' }}>{machine.designation}</AppText>
      {machine.fleetNumber !== null && <AppText variant="muted">{t('siteEquipment.fleetNumber', { number: `\u2068${machine.fleetNumber}\u2069` })}</AppText>}
      <AppText variant="muted">{t('siteEquipment.dates', { start: dayLabel(machine.startDate, locale), end: dayLabel(machine.endDate, locale) })}</AppText>
    </Card>
  );
}

/** From the menu: on a worksite chosen among those the account sees — straight on it when there is one. */
export function SiteEquipmentPicker() {
  const { t } = useI18n();
  const { user } = useSession();
  const allows = useAllows();
  const list = useWorksites(user?.id ?? '');
  const worksites = (list.data?.value ?? []).filter((worksite) => allows(Permission.WORKSITE_READ, worksite.id));
  const [chosen, setChosen] = useState<string | null>(null);
  const notKnown = useNotKnown(list);
  if (notKnown) {
    return notKnown;
  }
  const worksiteId = chosen ?? (worksites.length === 1 ? worksites[0]!.id : null);
  if (worksiteId) {
    return <SiteEquipmentScreen key={worksiteId} worksiteId={worksiteId} />;
  }
  return (
    <Screen>
      <AppText>{t(worksites.length === 0 ? 'siteEquipment.noWorksite' : 'siteEquipment.chooseWorksite')}</AppText>
      <View style={styles.chips}>
        {worksites.map((worksite, index) => (
          <Chip key={worksite.id} on={false} label={worksiteLabels(worksites)[index]!} onPress={() => setChosen(worksite.id)} />
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
