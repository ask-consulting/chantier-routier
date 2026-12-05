import { router } from 'expo-router';
import { ChevronRight, CircleCheck } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { PRESENT_THIS_MORNING, TEAM, TEAM_WORKSITE } from '@/preview';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text } from '@/shared/theme/tokens';
import { AppText, Avatar, Button, Card, PreviewBanner, Screen } from '@/shared/ui/kit';
import { toggled } from '@/shared/lib/sets';
import { markAll } from '../model/team';

/**
 * The roll call, one tap per person: the whole row is the target. Present
 * rows turn green *and* say « Présent »; the count follows.
 */
export function TeamScreen() {
  const colors = useColors();
  const [present, setPresent] = useState<ReadonlySet<string>>(() => new Set(PRESENT_THIS_MORNING));
  const [validated, setValidated] = useState(false);

  const change = (next: Set<string>) => {
    setPresent(next);
    setValidated(false);
  };

  return (
    <Screen>
      <PreviewBanner>L&apos;équipe est fictive et le pointage n&apos;est pas enregistré.</PreviewBanner>
      <Card style={{ padding: space.lg, gap: space.md }}>
        <View style={styles.between}>
          <View>
            <AppText variant="title">Pointage du jour</AppText>
            <AppText variant="muted">{TEAM_WORKSITE}</AppText>
          </View>
          <View style={{ alignItems: 'flex-end' }} accessibilityLiveRegion="polite">
            <AppText style={{ fontSize: text.xxl, fontWeight: '700', color: colors.success }}>
              {present.size} / {TEAM.length}
            </AppText>
            <AppText variant="small">présents</AppText>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button style={{ flex: 1 }} onPress={() => change(markAll(TEAM, true))}>
            Tous présents
          </Button>
          <Button style={{ flex: 1 }} onPress={() => change(markAll(TEAM, false))}>
            Personne
          </Button>
        </View>
        {TEAM.map((member) => {
          const here = present.has(member.id);
          return (
            <View key={member.id} style={styles.line}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${member.name}, ${here ? 'présent' : 'absent'}`}
                accessibilityState={{ selected: here }}
                onPress={() => change(toggled(present, member.id))}
                style={[
                  styles.row,
                  {
                    borderColor: here ? colors.success : colors.border,
                    backgroundColor: here ? colors.successSubtle : colors.surfaceRaised,
                  },
                ]}
              >
                <Avatar name={member.name} tone={member.tone} size="lg" decorative />
                <View style={{ flex: 1 }}>
                  <AppText style={{ fontWeight: '700' }}>{member.name}</AppText>
                  <AppText variant="muted">{member.role}</AppText>
                </View>
                <View style={[styles.pill, { backgroundColor: here ? colors.success : colors.surfaceMuted }]}>
                  <AppText variant="muted" style={{ fontWeight: '700', color: here ? colors.fgOnAccent : colors.fgMuted }}>
                    {here ? 'Présent' : 'Absent'}
                  </AppText>
                </View>
              </Pressable>
              {/* Beside the row, not inside it: one target per tap. */}
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={`Voir la fiche de ${member.name}`}
                onPress={() => router.push(`/team/${member.id}`)}
                hitSlop={8}
                style={styles.more}
              >
                <ChevronRight size={22} color={colors.fgMuted} />
              </Pressable>
            </View>
          );
        })}
        {validated ? (
          <View style={[styles.done, { backgroundColor: colors.successSubtle }]}>
            <CircleCheck size={18} color={colors.successOnSubtle} />
            <AppText style={{ color: colors.successOnSubtle, fontWeight: '600' }}>
              Pointage validé : {present.size} présent{present.size > 1 ? 's' : ''}.
            </AppText>
          </View>
        ) : (
          <Button variant="primary" style={{ minHeight: 52 }} onPress={() => setValidated(true)}>
            Valider le pointage
          </Button>
        )}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  more: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
  row: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.surface, borderWidth: 2 },
  pill: { height: 32, paddingHorizontal: space.md, borderRadius: radius.pill, justifyContent: 'center' },
  done: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.control },
});
