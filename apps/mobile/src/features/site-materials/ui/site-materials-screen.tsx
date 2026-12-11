import { Permission } from '@chantia/shared';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { amountOf } from '@/features/deliveries/model/delivery';
import { keptSaid } from '@/features/journal/model/day';
import { leavesOf } from '@/features/planning/model/planning';
import { usePlanning } from '@/features/planning/queries';
import { useSession } from '@/features/session/session-provider';
import { useNotKnown } from '@/features/session/ui/not-known';
import { useAllows } from '@/features/session/use-permission';
import { useWorksites } from '@/features/worksites/queries';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { space } from '@/shared/theme/tokens';
import { AppText, Button, Card, Chip, Notice, Screen } from '@/shared/ui/kit';
import { byTask, nameOf } from '../model';
import { useSeesSiteMaterials, useSiteMaterials } from '../queries';

/** A name from the API, isolated: it never turns the sentence around it. */
const isolate = (text: string) => `\u2068${text}\u2069`;

/**
 * What the worksite's tasks plan of each material — read only, never a price
 * (dropped as the API answers). Planning it stays on the web.
 */
export function SiteMaterialsScreen({ worksiteId }: { worksiteId: string }) {
  const { t, locale } = useI18n();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const sees = useSeesSiteMaterials(worksiteId);
  const read = useSiteMaterials(accountId, worksiteId, sees);
  const plan = usePlanning(accountId, worksiteId, sees);
  const notKnown = useNotKnown();
  if (notKnown) {
    return notKnown;
  }
  if (!sees) {
    return (
      <Screen>
        <AppText>{t('siteMaterials.noAccess')}</AppText>
      </Screen>
    );
  }
  // The task's place in the planning, « Chaussée › Enrobés »; its id alone never shown.
  const taskNames = new Map((plan.data ? leavesOf(plan.data.value.lines) : []).map(({ line, path }) => [line.id, [...path, line.label].join(' › ')]));
  const tasks = read.data ? byTask(read.data.value) : null;
  return (
    <Screen>
      <AppText variant="title">{t('siteMaterials.title')}</AppText>
      {read.data?.keptAt != null && <Notice>{keptSaid(t, 'siteMaterials', read.data.keptAt, locale)}</Notice>}
      {!tasks ? (
        <View style={{ gap: space.sm }}>
          <AppText variant="muted">{t(read.isError ? 'siteMaterials.failed' : 'siteMaterials.loading')}</AppText>
          {read.isError && <Button onPress={() => void read.refetch()}>{t('worksites.retry')}</Button>}
        </View>
      ) : tasks.length === 0 ? (
        <AppText variant="muted">{t('siteMaterials.none')}</AppText>
      ) : (
        tasks.map(({ taskId, lines }) => (
          <Card key={taskId} style={styles.card}>
            <AppText style={{ fontWeight: '700' }}>{taskNames.has(taskId) ? isolate(taskNames.get(taskId)!) : t('siteMaterials.taskUnnamed')}</AppText>
            {lines.map((line) => (
              <AppText key={line.id} variant="muted">
                {t('siteMaterials.line', { material: isolate(nameOf(line, locale)), quantity: amountOf(line.quantity, line.unit, t) })}
              </AppText>
            ))}
          </Card>
        ))
      )}
    </Screen>
  );
}

/** From the menu: on a worksite chosen among those the account reads — straight on it when there is one. */
export function SiteMaterialsPicker() {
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
    return <SiteMaterialsScreen key={worksiteId} worksiteId={worksiteId} />;
  }
  return (
    <Screen>
      <AppText>{t(worksites.length === 0 ? 'siteMaterials.noWorksite' : 'siteMaterials.chooseWorksite')}</AppText>
      <View style={styles.chips}>
        {worksites.map((worksite) => (
          <Chip key={worksite.id} on={false} label={worksite.name} onPress={() => setChosen(worksite.id)} />
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
