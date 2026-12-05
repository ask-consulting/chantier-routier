import { ApiError, monthOf, previousMonth } from '@chantia/shared';
import { ChevronLeft, ChevronRight, CloudOff } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useOnline } from '@/shared/api/online';
import { formatAmount } from '@/shared/lib/format';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text, type Colors } from '@/shared/theme/tokens';
import { AppText, Avatar, Button, Card, Screen } from '@/shared/ui/kit';
import { monthCells, monthLabel, presence, type DayState } from '../model/team';
import { useWorkerMonth } from '../queries';

const WEEKDAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const SAID: Record<Exclude<DayState, 'blank'>, string> = { present: 'présent', absent: 'absent', none: 'pas pointé' };

function nextMonth(month: string): string {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7));
  return index === 12 ? `${year + 1}-01` : `${year}-${String(index + 1).padStart(2, '0')}`;
}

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
          <AppText style={{ flex: 1 }}>La fiche se lit en ligne. Elle s’affichera au retour du réseau.</AppText>
        </Card>
      </Screen>
    );
  }
  if (read.isPending) {
    return (
      <Screen edges={['bottom']}>
        <AppText variant="muted">Lecture de la fiche…</AppText>
      </Screen>
    );
  }
  if (read.isError) {
    const unknown = read.error instanceof ApiError && read.error.status === 404;
    return (
      <Screen edges={['bottom']}>
        <AppText variant="title">{unknown ? 'Cet ouvrier n’est pas sur ce chantier.' : 'La fiche n’a pas pu être lue.'}</AppText>
        {unknown ? null : <Button onPress={() => void read.refetch()}>Réessayer</Button>}
      </Screen>
    );
  }

  const worker = read.data;
  const cells = monthCells(month, worker.days);
  const { present, pending } = presence(worker.days);
  const label = monthLabel(month);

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
          icon={<ChevronLeft size={18} color={colors.fg} />}
          accessibilityLabel={`Mois précédent, ${monthLabel(previousMonth(month))}`}
          onPress={() => setMonth(previousMonth(month))}
        >
          Avant
        </Button>
        <AppText variant="title" style={{ flex: 1, textAlign: 'center' }}>
          {label}
        </AppText>
        <Button
          icon={<ChevronRight size={18} color={colors.fg} />}
          accessibilityLabel={`Mois suivant, ${monthLabel(nextMonth(month))}`}
          disabled={month >= current}
          onPress={() => setMonth(nextMonth(month))}
        >
          Après
        </Button>
      </View>

      <Card style={{ padding: space.lg, gap: space.md }}>
        <View style={styles.figure}>
          <AppText style={{ fontSize: text.xl, fontWeight: '700' }}>{`${present} ${present > 1 ? 'jours' : 'jour'}`}</AppText>
          <AppText variant="muted" style={{ flex: 1, textAlign: 'right' }}>
            {pending > 0 ? `de présence, dont ${pending} pas encore ${pending > 1 ? 'validés' : 'validé'}` : 'de présence'}
          </AppText>
        </View>
        {worker.pay ? (
          <View style={{ gap: space.xs }}>
            <View style={styles.figure}>
              <AppText style={{ fontSize: text.xl, fontWeight: '700' }}>{formatAmount(worker.pay.total)}</AppText>
              <AppText variant="muted" style={{ flex: 1, textAlign: 'right' }}>
                aux taux de chaque jour
              </AppText>
            </View>
            {worker.pay.daysByTask > 0 ? (
              <AppText variant="small">
                {`${worker.pay.daysByTask} ${worker.pay.daysByTask > 1 ? 'jours payés' : 'jour payé'} à la tâche, hors de ce montant.`}
              </AppText>
            ) : null}
          </View>
        ) : null}
      </Card>

      <Card style={{ padding: space.lg, gap: space.md }}>
        <View style={styles.week}>
          {WEEKDAYS.map((day, index) => (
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
                    ? `${cell.day} ${label} : ${SAID[cell.state]}${cell.pending ? ', pas encore validé' : ''}`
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
                <AppText variant="small">{state === 'present' ? 'Présent' : state === 'absent' ? 'Absent' : 'Pas pointé'}</AppText>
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
  week: { flexDirection: 'row' },
  cellText: { width: `${100 / 7}%`, textAlign: 'center' },
  calendar: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 4 },
  cell: { width: `${100 / 7 - 1}%`, marginHorizontal: '0.5%', height: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
});
