import { ApiError, daysUntil, Permission, siteToday, type IMyWorksite } from '@chantia/shared';
import { router } from 'expo-router';
import { ArrowLeft, HardHat } from 'lucide-react-native';
import { useState } from 'react';
import { I18nManager, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActivityFeed } from '@/features/activity/ui/activity-feed';
import { rememberWorksite } from '@/features/attendance/last-worksite';
import { formatDay, keptSaid } from '@/features/journal/model/day';
import { useSession } from '@/features/session/session-provider';
import { usePermission } from '@/features/session/use-permission';
import { HSE_READY } from '@/features/hse/hse-ready';
import { useSeesSiteMachines } from '@/features/site-equipment/queries';
import { useSeesClientContacts } from '@/features/client-contacts/queries';
import { EQUIPMENT_DAY_READY } from '@/features/equipment-day/ready';
import { NetworkError } from '@/shared/api/http-client';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { toneFor } from '@/shared/lib/format';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text } from '@/shared/theme/tokens';
import { AppText, Avatar, Badge, Button, Card, Cover, Notice, ProgressBar, Screen } from '@/shared/ui/kit';
import { HEALTH_TONE } from '../model/worksites';
import { Figures } from './figures';
import { useDeadline, useWorksite, useWorksiteCosts } from '../queries';

type Tab = 'activity' | 'phases' | 'next' | 'figures' | 'costs';

/**
 * A worksite as a profile: the band, its round face overlapping it, who it is
 * for, three figures in tiles, then its sections as tabs. The costs are a tab
 * only for whoever reads budgets on this worksite.
 */
export function WorksiteScreen({ id }: { id: string }) {
  const { user } = useSession();
  return user ? <WorksiteOf accountId={user.id} id={id} /> : null;
}

function WorksiteOf({ accountId, id }: { accountId: string; id: string }) {
  const { t } = useI18n();
  const read = useWorksite(accountId, id);

  if (read.isPending) {
    return (
      <Screen edges={['top', 'bottom']}>
        <AppText variant="muted">{t('worksites.detail.loading')}</AppText>
      </Screen>
    );
  }
  if (read.isError) {
    const unknown = read.error instanceof ApiError && read.error.status === 404;
    return (
      <Screen edges={['top', 'bottom']}>
        <AppText variant="title">
          {unknown ? t('worksites.detail.notFound') : read.error instanceof NetworkError ? t('worksites.offline') : t('worksites.detail.failed')}
        </AppText>
        {unknown ? null : <Button onPress={() => void read.refetch()}>{t('worksites.retry')}</Button>}
        <Button onPress={() => router.back()}>{t('worksites.detail.back')}</Button>
      </Screen>
    );
  }
  return <Profile accountId={accountId} worksite={read.data.value} keptAt={read.data.keptAt} />;
}

function Profile({ accountId, worksite, keptAt }: { accountId: string; worksite: IMyWorksite; keptAt: number | null }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { t, locale } = useI18n();
  const seesCosts = usePermission(Permission.BUDGET_READ, worksite.id);
  // The feed's route asks worksite:read on this worksite: a worksite kept offline, the right gone since, asks nothing.
  const readsWorksite = usePermission(Permission.WORKSITE_READ, worksite.id);
  const seesContract = usePermission(Permission.CONTRACT_READ, worksite.id);
  const seesStatements = usePermission(Permission.MEASUREMENT_READ, worksite.id);
  const seesMachines = useSeesSiteMachines(worksite.id);
  const seesContacts = useSeesClientContacts(worksite.id);
  // The safety reports: read under hse:read, the author's own under hse:report (docs/36 §5).
  const readsSafety = usePermission(Permission.HSE_READ, worksite.id);
  const reportsSafety = usePermission(Permission.HSE_REPORT, worksite.id);
  const seesSafety = readsSafety || reportsSafety;
  const canRecord = usePermission(Permission.TIMESHEET_RECORD, worksite.id);
  const canProgress = usePermission(Permission.PROGRESS_RECORD, worksite.id);
  const logsMachines = usePermission(Permission.EQUIPMENT_LOG, worksite.id);
  const [chosen, setChosen] = useState<Tab>('phases');
  // A tab that is not offered is never shown, even if it was chosen.
  const tabs: Tab[] = [...(readsWorksite ? (['activity'] as const) : []), 'phases', 'next', 'figures', ...(seesCosts ? (['costs'] as const) : [])];
  const tab: Tab = tabs.includes(chosen) ? chosen : 'phases';

  const tone = toneFor(worksite.id);
  const stats = [
    {
      label: t('worksites.detail.progress'),
      value: `${worksite.progress} %`,
      sub: t('worksites.detail.planned', { value: worksite.plannedProgress }),
    },
    {
      label: t('worksites.detail.delay'),
      value: worksite.delayDays > 0 ? t('worksites.detail.delayDays', { count: worksite.delayDays }) : t('worksites.detail.onTime'),
      sub: worksite.nextSteps[0]?.label ?? '—',
      danger: worksite.delayDays > 0,
    },
    {
      label: t('worksites.detail.team'),
      value: String(worksite.memberCount),
      sub: t('worksites.detail.assigned', { count: worksite.memberCount }),
    },
  ];

  return (
    // No header and no tab bar: the cover runs under the status bar, and the
    // bottom keeps clear of Android's buttons.
    <Screen edges={['bottom']} style={{ padding: 0, paddingTop: 0, gap: space.md }}>
      <Card style={{ borderRadius: 0, borderWidth: 0 }}>
        <Cover tone={tone} height={150 + insets.top}>
          <HardHat size={84} color={colors.fg} style={{ position: 'absolute', end: space.xl, top: space.lg + insets.top, opacity: 0.12 }} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('worksites.detail.back')}
            onPress={() => router.back()}
            // 40 drawn, 44 pressed.
            hitSlop={2}
            style={[styles.back, { backgroundColor: colors.surfaceRaised, top: space.md + insets.top }]}
          >
            {/* An arrow that points back in either direction of reading. */}
            <ArrowLeft size={20} color={colors.fg} style={{ transform: [{ scaleX: I18nManager.isRTL ? -1 : 1 }] }} />
          </Pressable>
        </Cover>
        <View style={{ paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.md }}>
          <View style={styles.faceRow}>
            <Avatar name={worksite.name} tone={tone} size="xl" decorative style={{ borderWidth: 4, borderColor: colors.surfaceRaised }} />
            <Badge tone={HEALTH_TONE[worksite.health]}>{t(`worksites.health.${worksite.health}`)}</Badge>
          </View>
          <View style={{ gap: 2 }}>
            <AppText variant="small">{worksite.code}</AppText>
            <AppText variant="heading">{worksite.name}</AppText>
            {worksite.client ? <AppText variant="muted">{worksite.client}</AppText> : null}
            {worksite.plannedStartDate && worksite.plannedEndDate ? (
              <AppText variant="muted">
                {t('worksites.detail.dates', { start: worksite.plannedStartDate, end: worksite.plannedEndDate })}
              </AppText>
            ) : null}
            {seesContract ? <MarketDeadline accountId={accountId} worksiteId={worksite.id} /> : null}
            {seesContract ? (
              <Button accessibilityLabel={t('contract.open')} onPress={() => router.push({ pathname: '/contract', params: { worksite: worksite.id } })}>
                {t('contract.open')}
              </Button>
            ) : null}
            {seesStatements ? (
              <Button accessibilityLabel={t('measurements.open')} onPress={() => router.push({ pathname: '/measurements', params: { worksite: worksite.id } })}>
                {t('measurements.open')}
              </Button>
            ) : null}
          </View>
          {keptAt !== null && <Notice>{keptSaid(t, 'worksites', keptAt, locale)}</Notice>}
          <View style={styles.tiles}>
            {stats.map((stat) => (
              <View key={stat.label} style={[styles.tile, { backgroundColor: colors.surface }]}>
                <AppText variant="small">{stat.label}</AppText>
                <AppText style={{ fontSize: text.xl, fontWeight: '700', color: stat.danger ? colors.dangerOnSubtle : colors.fg }}>
                  {stat.value}
                </AppText>
                <AppText variant="small" numberOfLines={1}>
                  {stat.sub}
                </AppText>
              </View>
            ))}
          </View>
          {canRecord ? (
            <Button
              variant="primary"
              onPress={() => {
                // The roll call opens on this worksite, and keeps it for the next time.
                void rememberWorksite(accountId, worksite.id);
                router.push({ pathname: '/team', params: { worksite: worksite.id } });
              }}
            >
              {t('worksites.detail.rollCall')}
            </Button>
          ) : null}
          {canProgress ? (
            <Button onPress={() => router.push({ pathname: '/progress', params: { worksite: worksite.id } })}>{t('worksites.detail.recordProgress')}</Button>
          ) : null}
          {EQUIPMENT_DAY_READY && logsMachines ? (
            <Button onPress={() => router.push({ pathname: '/equipment-day', params: { worksite: worksite.id } })}>{t('equipmentDay.enter')}</Button>
          ) : null}
          {HSE_READY && seesSafety ? (
            <>
              <Button onPress={() => router.push({ pathname: '/hse-events', params: { worksite: worksite.id } })}>{t('hse.read.open')}</Button>
              <Button onPress={() => router.push({ pathname: '/hse-talks', params: { worksite: worksite.id } })}>{t('hse.talks.open')}</Button>
            </>
          ) : null}
          {seesContacts ? (
            <Button onPress={() => router.push({ pathname: '/client-contacts', params: { worksite: worksite.id } })}>{t('clientContacts.open')}</Button>
          ) : null}
          {seesMachines ? (
            <Button onPress={() => router.push({ pathname: '/site-equipment', params: { worksite: worksite.id } })}>{t('siteEquipment.open')}</Button>
          ) : null}
          {/* Read with worksite:read alone (docs/24). */}
          <Button onPress={() => router.push({ pathname: '/planning', params: { worksite: worksite.id } })}>{t('worksites.detail.planning')}</Button>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
          {tabs.map((key) => (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === key }}
              onPress={() => setChosen(key)}
              style={[styles.tab, { borderBottomColor: tab === key ? colors.primary : 'transparent' }]}
            >
              <AppText style={{ fontWeight: '700', color: tab === key ? colors.primaryOnSubtle : colors.fgMuted }}>
                {t(`worksites.detail.tabs.${key}`)}
              </AppText>
            </Pressable>
          ))}
        </ScrollView>
      </Card>

      <View style={{ paddingHorizontal: space.md }}>
        {tab === 'activity' ? (
          <ActivityFeed accountId={accountId} worksiteId={worksite.id} />
        ) : tab === 'phases' ? (
          <Phases worksite={worksite} />
        ) : tab === 'next' ? (
          <NextSteps worksite={worksite} />
        ) : tab === 'figures' ? (
          <Figures accountId={accountId} id={worksite.id} />
        ) : (
          <Costs accountId={accountId} id={worksite.id} />
        )}
      </View>
    </Screen>
  );
}

function Phases({ worksite }: { worksite: IMyWorksite }) {
  const colors = useColors();
  const { t } = useI18n();
  return (
    <Card style={{ padding: space.lg, gap: space.lg }}>
      {worksite.phases.length === 0 ? <AppText variant="muted">{t('worksites.detail.noPhases')}</AppText> : null}
      {worksite.phases.map((phase, index) => (
        <View key={`${index}-${phase.label}`} style={{ gap: 6 }}>
          <View style={styles.between}>
            <AppText style={{ fontWeight: '500', flex: 1 }}>{phase.label}</AppText>
            <AppText variant="muted">{phase.progress} %</AppText>
          </View>
          <ProgressBar value={phase.progress} color={phase.progress >= 100 ? colors.success : colors.primary} />
        </View>
      ))}
    </Card>
  );
}

function NextSteps({ worksite }: { worksite: IMyWorksite }) {
  const { t } = useI18n();
  return (
    <Card style={{ padding: space.lg, gap: space.md }}>
      {worksite.nextSteps.length === 0 ? <AppText variant="muted">{t('worksites.detail.noSteps')}</AppText> : null}
      {worksite.nextSteps.map((step, index) => (
        <View key={`${index}-${step.label}`} style={styles.between}>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText style={{ fontWeight: '500' }}>{step.label}</AppText>
            {step.plannedStart ? <AppText variant="small">{step.plannedStart}</AppText> : null}
          </View>
          {step.isControl ? <Badge tone="signal">{t('worksites.detail.control')}</Badge> : null}
        </View>
      ))}
    </Card>
  );
}

/** Online only: nothing of it is kept on the phone. */
function Costs({ accountId, id }: { accountId: string; id: string }) {
  const colors = useColors();
  const { t, formatAmount } = useI18n();
  const online = useOnline();
  const costs = useWorksiteCosts(accountId, id);

  if (!online) {
    return (
      <Card style={{ padding: space.lg }}>
        <AppText variant="muted">{t('worksites.detail.costsOffline')}</AppText>
      </Card>
    );
  }
  if (costs.isPending) {
    return (
      <Card style={{ padding: space.lg }}>
        <AppText variant="muted">{t('worksites.detail.costsLoading')}</AppText>
      </Card>
    );
  }
  if (costs.isError) {
    return (
      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="muted">{t('worksites.detail.costsFailed')}</AppText>
        <Button onPress={() => void costs.refetch()}>{t('worksites.retry')}</Button>
      </Card>
    );
  }
  const { actualCost, totalBudget, laborCost, expensesCost, equipmentCost, unratedDays, unpricedAssignments } = costs.data;
  const used = totalBudget ? Math.min(100, Math.round((actualCost / totalBudget) * 100)) : 0;
  return (
    <Card style={{ padding: space.lg, gap: space.md }}>
      <AppText variant="small">{t('worksites.detail.spent')}</AppText>
      <AppText variant="heading">{formatAmount(actualCost)}</AppText>
      {totalBudget ? (
        <>
          <AppText variant="muted">{t('worksites.detail.ofBudget', { amount: formatAmount(totalBudget) })}</AppText>
          <ProgressBar value={used} color={actualCost > totalBudget ? colors.danger : colors.primary} />
        </>
      ) : (
        <AppText variant="muted">{t('worksites.detail.noBudget')}</AppText>
      )}
      {(
        [
          ['worksites.detail.labor', laborCost],
          // The words of « Coûts », the same figure.
          ['siteCosts.expenses', expensesCost, 'siteCosts.expensesHelp'],
          ['worksites.detail.equipment', equipmentCost],
        ] as const
      ).map(([label, amount, help]) => (
        <View key={label}>
          <View style={styles.between}>
            <AppText style={{ flexShrink: 1 }}>{t(label)}</AppText>
            <AppText style={{ fontWeight: '600' }}>{formatAmount(amount)}</AppText>
          </View>
          {help && <AppText variant="small">{t(help)}</AppText>}
        </View>
      ))}
      {unratedDays > 0 ? <AppText variant="small">{t('worksites.detail.unrated', { count: unratedDays })}</AppText> : null}
      {unpricedAssignments > 0 ? <AppText variant="small">{t('worksites.detail.unpriced', { count: unpricedAssignments })}</AppText> : null}
    </Card>
  );
}

/**
 * The market's last day and how far it is (docs/28), read only: « Fin du
 * marché : … · J-12 », or the days late once past. Nothing without a market
 * sheet, nor while it is read; without the order to start, its time alone.
 */
function MarketDeadline({ accountId, worksiteId }: { accountId: string; worksiteId: string }) {
  const colors = useColors();
  const { t, locale } = useI18n();
  const deadline = useDeadline(accountId, worksiteId, true).data?.value;
  if (!deadline) {
    return null;
  }
  if (!deadline.contractualEndDate) {
    return deadline.durationDays === null ? null : (
      <AppText variant="muted">{`${t('worksites.deadline.duration', { count: deadline.durationDays })} · ${t('worksites.deadline.noOrder')}`}</AppText>
    );
  }
  const left = daysUntil(deadline.contractualEndDate, siteToday(new Date()));
  const when =
    left === null ? null : left > 0 ? t('worksites.deadline.left', { count: left }) : left === 0 ? t('worksites.deadline.lastDay') : t('worksites.deadline.late', { count: -left });
  const end = t('worksites.deadline.end', { day: formatDay(deadline.contractualEndDate, locale) });
  return (
    <AppText variant="muted" style={left !== null && left < 0 ? { color: colors.dangerOnSubtle } : undefined}>
      {when ? `${end} · ${when}` : end}
    </AppText>
  );
}

const styles = StyleSheet.create({
  back: { position: 'absolute', top: space.md, start: space.md, width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  faceRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: -42 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: { width: '48.5%', borderRadius: radius.control, padding: space.md, gap: 2 },
  tab: { minHeight: 48, paddingHorizontal: space.lg, justifyContent: 'center', borderBottomWidth: 3 },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.md },
});
