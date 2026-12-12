import { FigureAlertKind, type IFigureAlert, type IMaterialFigures, type IPlanFigures, type IWorksiteFigures } from '@chantia/shared';
import { StyleSheet, View } from 'react-native';
import { amountOf, lineName } from '@/features/deliveries/model/delivery';
import { formatDay } from '@/features/journal/model/day';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { space } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Badge, Button, Card, ProgressBar } from '@/shared/ui/kit';
import { useWorksiteFigures } from '../queries';

/**
 * The worksite's quantities (docs/20): what is missing, the plan against its
 * dates, the materials received against what the tasks need — never an
 * amount. Online only: nothing of it is kept on the phone. A block the API
 * leaves out, for want of its right, shows nothing.
 */
export function Figures({ accountId, id }: { accountId: string; id: string }) {
  const { t, locale } = useI18n();
  const online = useOnline();
  const figures = useWorksiteFigures(accountId, id);

  if (!online) {
    return <Said text={t('worksites.detail.figures.offline')} />;
  }
  if (figures.isPending) {
    return <Said text={t('worksites.detail.figures.loading')} />;
  }
  if (figures.isError) {
    return (
      <Card style={styles.card}>
        <AppText variant="muted">{t('worksites.detail.figures.failed')}</AppText>
        <Button onPress={() => void figures.refetch()}>{t('worksites.retry')}</Button>
      </Card>
    );
  }
  const { asOf, gaps, plan, materials } = figures.data;
  return (
    <View style={{ gap: space.md }}>
      <AppText variant="small">{t('worksites.detail.figures.asOf', { date: formatDay(asOf, locale) })}</AppText>
      {/* Absent for an outside party: no block, never « nothing missing ». */}
      {gaps ? <Gaps gaps={gaps} /> : null}
      {plan ? <Plan plan={plan} /> : null}
      {materials ? <Materials materials={materials} /> : null}
    </View>
  );
}

function Said({ text }: { text: string }) {
  return (
    <Card style={styles.card}>
      <AppText variant="muted">{text}</AppText>
    </Card>
  );
}

/** What was not entered: counts only, the ones that are not nought. */
function Gaps({ gaps }: { gaps: NonNullable<IWorksiteFigures['gaps']> }) {
  const { t } = useI18n();
  const lines = (['unvalidatedDays', 'unassignedDays', 'unassignedExpenses'] as const).filter((key) => gaps[key] > 0);
  return (
    <Card style={styles.card}>
      <AppText variant="title">{t('worksites.detail.figures.toEnter')}</AppText>
      {lines.length === 0 ? <AppText variant="muted">{t('worksites.detail.figures.nothingMissing')}</AppText> : null}
      {lines.map((key) => (
        <AppText key={key}>{t(`worksites.detail.figures.${key}`, { count: gaps[key] })}</AppText>
      ))}
    </Card>
  );
}

/** Each kind its own words: a kind added to the contract fails the typecheck here, never said as another. */
const PLAN_ALERT: Record<Exclude<FigureAlertKind, FigureAlertKind.OVERCONSUMPTION>, string> = {
  [FigureAlertKind.LATE]: 'worksites.detail.figures.late',
  [FigureAlertKind.CONTROL_MISSING]: 'worksites.detail.figures.controlMissing',
  [FigureAlertKind.CONTROL_REFUSED]: 'worksites.detail.figures.controlRefused',
};
const planAlert = (kind: FigureAlertKind) => (kind === FigureAlertKind.OVERCONSUMPTION ? null : PLAN_ALERT[kind]);

function Plan({ plan }: { plan: IPlanFigures }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const labels = new Map(plan.tasks.map((task) => [task.taskId, task.label]));
  // Named by the API; else by the plan read; a task gone from both is still said, as « a task ».
  const about = (alert: IFigureAlert) =>
    alert.taskId ? (alert.label ?? labels.get(alert.taskId) ?? t('worksites.detail.figures.someTask')) : t('worksites.detail.figures.wholeWorksite');
  return (
    <Card style={styles.card}>
      <AppText variant="title">{t('worksites.detail.figures.plan')}</AppText>
      <AppText>{t('worksites.detail.figures.progress', { value: plan.progress })}</AppText>
      <ProgressBar value={plan.progress} color={colors.primary} />
      {plan.plannedEnd ? <AppText variant="muted">{t('worksites.detail.figures.plannedEnd', { date: formatDay(plan.plannedEnd, locale) })}</AppText> : null}
      {plan.forecastEnd ? <AppText variant="muted">{t('worksites.detail.figures.forecastEnd', { date: formatDay(plan.forecastEnd, locale) })}</AppText> : null}
      {plan.fragile ? <AppText variant="small">{t('worksites.detail.figures.fragile')}</AppText> : null}
      {plan.alerts.map((alert, at) => {
        const words = planAlert(alert.kind);
        // A kind this app does not know (a newer API): left out, never said as another.
        return words ? (
          <Badge key={`${alert.kind}-${alert.taskId ?? 'all'}-${at}`} tone="danger">
            {t(words, { task: about(alert) })}
          </Badge>
        ) : null;
      })}
    </Card>
  );
}

function Materials({ materials }: { materials: IMaterialFigures }) {
  const { t, locale } = useI18n();
  if (materials.materials.length === 0) {
    return null;
  }
  return (
    <Card style={styles.card}>
      <AppText variant="title">{t('worksites.detail.figures.materials')}</AppText>
      {materials.materials.map((material) => (
        <View key={`${material.materialId}-${material.unit}`} style={{ gap: 2 }}>
          <View style={styles.between}>
            <AppText style={{ fontWeight: '600', flex: 1 }}>{lineName(material, locale)}</AppText>
            {material.comparable && material.overconsumed ? <Badge tone="danger">{t('worksites.detail.figures.overconsumed')}</Badge> : null}
          </View>
          <AppText>{t('worksites.detail.figures.received', { amount: amountOf(material.received, material.unit, t) })}</AppText>
          {material.needed === null || material.neededUnit === null ? (
            <AppText variant="small">{t('worksites.detail.figures.noNeed')}</AppText>
          ) : (
            <>
              <AppText variant="muted">{t('worksites.detail.figures.needed', { amount: amountOf(material.needed, material.neededUnit, t) })}</AppText>
              {material.comparable ? null : <AppText variant="small">{t('worksites.detail.figures.notComparable')}</AppText>}
            </>
          )}
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.sm },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.md },
});
