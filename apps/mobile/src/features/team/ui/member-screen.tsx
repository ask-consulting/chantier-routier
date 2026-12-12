import { ApiError, monthOf, nextMonth, previousMonth } from '@chantia/shared';
import { ChevronLeft, ChevronRight, CloudOff } from 'lucide-react-native';
import { useState } from 'react';
import { I18nManager, StyleSheet, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text, type Colors } from '@/shared/theme/tokens';
import { AppText, Avatar, Button, Card, Screen } from '@/shared/ui/kit';
import { monthCells, monthLabel, presence, type DayState } from '../model/team';
import { useWorkerMonth } from '../queries';

function dayStyle(colors: Colors, state: DayState) {
  switch (state) {
    case 'present':
      return { backgroundColor: colors.success, color: colors.fgOnAccent };
    case 'absent':
      return { backgroundColor: colors.dangerSubtle, color: colors.dangerOnSubtle, borderColor: colors.danger, borderWidth: 1 };
    case 'none':
      return { backgroundColor: colors.surfaceMuted, color: colors.fgMuted };
    default:
      return { backgroundColor: 'transparent', color: colors.fgMuted };
  }
}

/**
 * A worker's month on one worksite, read from the API: what the foreman
 * compares with the pay. The days as the roll call kept them, this month or
 * the one before; the amount only when the API gives it — to whoever sees
 * pay on the worksite — never computed here. Online only: nothing of it is
 * kept on the phone.
 */
export function MemberScreen({ workerId, worksiteId }: { workerId: string; worksiteId: string }) {
  const colors = useColors();
  const { t, formatAmount } = useI18n();
  const online = useOnline();
  const { user } = useSession();
  const current = monthOf(new Date());
  const [month, setMonth] = useState(current);
  const read = useWorkerMonth(user?.id ?? '', worksiteId, workerId, month);

  if (!online) {
    return (
      <Screen edges={['bottom']}>
        <Card style={{ padding: space.lg, flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
          <CloudOff size={20} color={colors.fgMuted} />
          <AppText style={{ flex: 1 }}>{t('member.offline')}</AppText>
        </Card>
      </Screen>
    );
  }
  if (read.isPending) {
    return (
      <Screen edges={['bottom']}>
        <AppText variant="muted">{t('member.loading')}</AppText>
      </Screen>
    );
  }
  if (read.isError) {
    const unknown = read.error instanceof ApiError && read.error.status === 404;
    return (
      <Screen edges={['bottom']}>
        <AppText variant="title">{unknown ? t('member.unknown') : t('member.failed')}</AppText>
        {unknown ? null : <Button onPress={() => void read.refetch()}>{t('member.retry')}</Button>}
      </Screen>
    );
  }

  const worker = read.data;
  const cells = monthCells(month, worker.days);
  const { present, pending } = presence(worker.days);
  const label = monthLabel(month, t);
  const weekdays = t('member.weekdays').split(',');

  return (
    <Screen edges={['bottom']}>
      <Card style={{ padding: space.xl, alignItems: 'center', gap: space.md }}>
        <Avatar name={worker.workerName} size="xl" decorative />
        <View style={{ alignItems: 'center' }}>
          <AppText variant="heading">{worker.workerName}</AppText>
          {worker.qualification ? <AppText variant="muted">{worker.qualification}</AppText> : null}
        </View>
      </Card>

      <View style={styles.months}>
        <Button
          icon={<ChevronLeft size={18} color={colors.fg} style={{ transform: [{ scaleX: I18nManager.isRTL ? -1 : 1 }] }} />}
          accessibilityLabel={t('member.previousLabel', { month: monthLabel(previousMonth(month), t) })}
          onPress={() => setMonth(previousMonth(month))}
        >
          {t('member.previous')}
        </Button>
        <AppText variant="title" style={{ flex: 1, textAlign: 'center' }}>
          {label}
        </AppText>
        <Button
          icon={<ChevronRight size={18} color={colors.fg} style={{ transform: [{ scaleX: I18nManager.isRTL ? -1 : 1 }] }} />}
          accessibilityLabel={t('member.nextLabel', { month: monthLabel(nextMonth(month), t) })}
          disabled={month >= current}
          onPress={() => setMonth(nextMonth(month))}
        >
          {t('member.next')}
        </Button>
      </View>

      <Card style={{ padding: space.lg, gap: space.md }}>
        <View style={styles.figure}>
          <AppText style={{ fontSize: text.xl, fontWeight: '700' }}>{t('member.daysPresent', { count: present })}</AppText>
          <AppText variant="muted" style={styles.aside}>
            {pending > 0 ? t('member.presencePending', { count: pending }) : t('member.presence')}
          </AppText>
        </View>
        {worker.pay ? (
          <View style={{ gap: space.xs }}>
            <View style={styles.figure}>
              <AppText style={{ fontSize: text.xl, fontWeight: '700' }}>{formatAmount(worker.pay.total)}</AppText>
              <AppText variant="muted" style={styles.aside}>
                {t('member.payNote')}
              </AppText>
            </View>
            {worker.pay.daysByTask > 0 ? (
              <AppText variant="small">
                {t('member.daysByTask', { count: worker.pay.daysByTask })}
              </AppText>
            ) : null}
          </View>
        ) : null}
      </Card>

      <Card style={{ padding: space.lg, gap: space.md }}>
        <View style={styles.week}>
          {weekdays.map((day, index) => (
            <AppText key={index} variant="small" style={styles.cellText}>
              {day}
            </AppText>
          ))}
        </View>
        <View style={styles.calendar}>
          {cells.map((cell, index) => {
            const { color, ...box } = dayStyle(colors, cell.state);
            return (
              <View
                key={index}
                accessible={cell.day !== null}
                accessibilityLabel={
                  cell.day !== null && cell.state !== 'blank'
                    ? t(cell.pending ? 'member.dayPending' : 'member.day', { day: cell.day, month: label, state: t(`member.said.${cell.state}`) })
                    : undefined
                }
                style={[styles.cell, box, cell.pending ? { borderStyle: 'dashed', borderWidth: 1, borderColor: colors.fgMuted } : null]}
              >
                {cell.day !== null && <AppText style={{ color, fontWeight: '700', fontSize: text.sm }}>{cell.day}</AppText>}
              </View>
            );
          })}
        </View>
        <View style={{ flexDirection: 'row', gap: space.lg, flexWrap: 'wrap' }}>
          {(['present', 'absent', 'none'] as const).map((state) => {
            const { color: _color, ...box } = dayStyle(colors, state);
            return (
              <View key={state} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View style={[{ width: 12, height: 12, borderRadius: 3 }, box]} />
                <AppText variant="small">{t(`member.state.${state}`)}</AppText>
              </View>
            );
          })}
        </View>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  months: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  figure: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.md },
  // Pushed to the end of the row by `space-between`, in either direction of reading — never aligned « right ».
  aside: { flexShrink: 1 },
  week: { flexDirection: 'row' },
  cellText: { width: `${100 / 7}%`, textAlign: 'center' },
  calendar: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 4 },
  cell: { width: `${100 / 7 - 1}%`, marginHorizontal: '0.5%', minHeight: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
});
