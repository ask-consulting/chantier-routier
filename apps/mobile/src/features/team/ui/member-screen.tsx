import { Phone, Wallet } from 'lucide-react-native';
import { Linking, StyleSheet, View } from 'react-native';
import { TEAM } from '@/preview';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text, type Colors } from '@/shared/theme/tokens';
import { formatAmount } from '@/shared/lib/format';
import { AppText, Avatar, Badge, Button, Card, PreviewBanner, Screen } from '@/shared/ui/kit';
import { amountDue, daysWorked, detailsOf, monthGrid, type DayState } from '../model/team';

/** The month shown: the last full one of the demonstration. */
const YEAR = 2026;
const MONTH = 10;
const MONTH_NAME = 'novembre';
const WEEKDAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

function dayStyle(colors: Colors, state: DayState) {
  switch (state) {
    case 'present':
      return { backgroundColor: colors.success, color: colors.fgOnAccent };
    case 'absent':
      return { backgroundColor: colors.dangerSubtle, color: colors.dangerOnSubtle, borderColor: colors.danger, borderWidth: 1 };
    case 'rest':
      return { backgroundColor: colors.surfaceMuted, color: colors.fgMuted };
    default:
      return { backgroundColor: 'transparent', color: colors.fgMuted };
  }
}

/**
 * A worker's page, as a profile: the face, call, give an advance, then the
 * month — days worked, what is owed, a calendar of presence — and the worksites.
 */
export function MemberScreen({ id }: { id: string }) {
  const colors = useColors();
  const member = TEAM.find((candidate) => candidate.id === id);
  if (!member) {
    return (
      <Screen edges={['bottom']}>
        <AppText variant="title">Cet ouvrier n&apos;existe pas.</AppText>
      </Screen>
    );
  }

  const details = detailsOf(member.id);
  const cells = monthGrid(YEAR, MONTH, details.absentDays);
  const days = daysWorked(cells);
  const figures = [
    { value: `${days} jours`, label: `travaillés en ${MONTH_NAME}` },
    { value: formatAmount(amountDue(days, details.dailyRate, details.advance)), label: `à payer, à ${formatAmount(details.dailyRate)} par jour` },
    { value: formatAmount(details.advance), label: "d'avance déjà donnée" },
  ];

  return (
    <Screen edges={['bottom']}>
      <PreviewBanner>La fiche et les montants sont fictifs.</PreviewBanner>
      <Card style={{ padding: space.xl, alignItems: 'center', gap: space.md }}>
        <Avatar name={member.name} tone={member.tone} size="xl" decorative />
        <View style={{ alignItems: 'center' }}>
          <AppText variant="heading">{member.name}</AppText>
          <AppText variant="muted">
            {member.role} · {details.worksites.find((worksite) => worksite.current)?.name}
          </AppText>
        </View>
        <View style={{ flexDirection: 'row', gap: space.sm, alignSelf: 'stretch' }}>
          <Button
            variant="primary"
            style={{ flex: 1 }}
            icon={<Phone size={18} color={colors.fgOnAccent} />}
            onPress={() => Linking.openURL(`tel:${details.phone.replace(/\s/g, '')}`)}
          >
            Appeler
          </Button>
          <Button style={{ flex: 1 }} disabled icon={<Wallet size={18} color={colors.fg} />}>
            Avance
          </Button>
        </View>
      </Card>

      <Card style={{ padding: space.lg, gap: space.md }}>
        {figures.map((figure) => (
          <View key={figure.label} style={styles.figure}>
            <AppText style={{ fontSize: text.xl, fontWeight: '700' }}>{figure.value}</AppText>
            <AppText variant="muted" style={{ flex: 1, textAlign: 'right' }}>
              {figure.label}
            </AppText>
          </View>
        ))}
      </Card>

      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="title">Présence · {MONTH_NAME}</AppText>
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
                accessibilityLabel={cell.day ? `${cell.day} ${MONTH_NAME} : ${cell.state === 'present' ? 'présent' : cell.state === 'absent' ? 'absent' : 'repos'}` : undefined}
                style={[styles.cell, box]}
              >
                {cell.day !== null && <AppText style={{ color, fontWeight: '700', fontSize: text.sm }}>{cell.day}</AppText>}
              </View>
            );
          })}
        </View>
        <View style={{ flexDirection: 'row', gap: space.lg }}>
          {(['present', 'absent', 'rest'] as const).map((state) => {
            const { color: _color, ...box } = dayStyle(colors, state);
            return (
              <View key={state} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View style={[{ width: 12, height: 12, borderRadius: 3 }, box]} />
                <AppText variant="small">{state === 'present' ? 'Présent' : state === 'absent' ? 'Absent' : 'Repos'}</AppText>
              </View>
            );
          })}
        </View>
      </Card>

      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="title">Ses chantiers</AppText>
        {details.worksites.map((worksite) => (
          <View key={worksite.name} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <Avatar name={worksite.name} tone={worksite.current ? 'info' : 'neutral'} decorative />
            <View style={{ flex: 1 }}>
              <AppText style={{ fontWeight: '600' }}>{worksite.name}</AppText>
              <AppText variant="muted">{worksite.current ? `Depuis le ${worksite.since}` : `Terminé, commencé le ${worksite.since}`}</AppText>
            </View>
            {worksite.current && <Badge tone="info">En cours</Badge>}
          </View>
        ))}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  figure: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.md },
  week: { flexDirection: 'row' },
  cellText: { width: `${100 / 7}%`, textAlign: 'center' },
  calendar: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 4 },
  cell: { width: `${100 / 7 - 1}%`, marginHorizontal: '0.5%', height: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
});
