import { router } from 'expo-router';
import { ArrowLeft, HardHat } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WORKSITES } from '@/preview';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text } from '@/shared/theme/tokens';
import { formatAmount, percent, toneFor } from '@/shared/lib/format';
import { AppText, Avatar, Badge, Button, Card, Cover, PreviewBanner, ProgressBar, Screen } from '@/shared/ui/kit';
import { HEALTH_LABEL, HEALTH_TONE } from '../model/worksites';

type Tab = 'phases' | 'costs';

/**
 * A worksite as a profile: the band, its round face overlapping it, who it is
 * for, four figures in tiles, then its sections as tabs.
 */
export function WorksiteScreen({ id }: { id: string }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<Tab>('phases');
  const worksite = WORKSITES.find((candidate) => candidate.id === id);

  if (!worksite) {
    return (
      <Screen edges={['top', 'bottom']}>
        <AppText variant="title">Chantier introuvable</AppText>
        <Button onPress={() => router.back()}>Retour</Button>
      </Screen>
    );
  }

  const tone = toneFor(worksite.id);
  const stats = [
    { label: 'Avancement', value: `${worksite.progress} %`, sub: `Prévu : ${worksite.plannedProgress} %` },
    {
      label: 'Retard',
      value: worksite.delayDays > 0 ? `${worksite.delayDays} j` : 'Aucun',
      sub: worksite.next?.label ?? '—',
      danger: worksite.delayDays > 0,
    },
    { label: 'Équipe', value: String(worksite.memberCount), sub: 'personnes affectées' },
    { label: 'Budget utilisé', value: `${percent(worksite.spent, worksite.budget)} %`, sub: formatAmount(worksite.spent) },
  ];

  return (
    // No header and no tab bar: the cover runs under the status bar, and the
    // bottom keeps clear of Android's buttons.
    <Screen edges={['bottom']} style={{ padding: 0, paddingTop: 0, gap: space.md }}>
      <Card style={{ borderRadius: 0, borderWidth: 0 }}>
        <Cover tone={tone} height={150 + insets.top}>
          <HardHat size={84} color={colors.fg} style={{ position: 'absolute', right: space.xl, top: space.lg + insets.top, opacity: 0.12 }} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retour"
            onPress={() => router.back()}
            style={[styles.back, { backgroundColor: colors.surfaceRaised, top: space.md + insets.top }]}
          >
            <ArrowLeft size={20} color={colors.fg} />
          </Pressable>
        </Cover>
        <View style={{ paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.md }}>
          <View style={styles.faceRow}>
            <Avatar
              name={worksite.name}
              tone={tone}
              size="xl"
              decorative
              style={{ borderWidth: 4, borderColor: colors.surfaceRaised }}
            />
            <Badge tone={HEALTH_TONE[worksite.health]}>{HEALTH_LABEL[worksite.health]}</Badge>
          </View>
          <View>
            <AppText variant="small">{worksite.code}</AppText>
            <AppText variant="heading">{worksite.name}</AppText>
            <AppText variant="muted">
              {worksite.place} · {worksite.client}
            </AppText>
          </View>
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
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button variant="primary" style={{ flex: 1 }} onPress={() => router.push('/compose')}>
              Publier
            </Button>
            <Button style={{ flex: 1 }} onPress={() => router.push('/team')}>
              Pointer
            </Button>
          </View>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
          {(['phases', 'costs'] as const).map((key) => (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === key }}
              onPress={() => setTab(key)}
              style={[styles.tab, { borderBottomColor: tab === key ? colors.primary : 'transparent' }]}
            >
              <AppText style={{ fontWeight: '700', color: tab === key ? colors.primaryOnSubtle : colors.fgMuted }}>
                {key === 'phases' ? 'Phases' : 'Coûts'}
              </AppText>
            </Pressable>
          ))}
        </ScrollView>
      </Card>
      <View style={{ paddingHorizontal: space.md }}>
        <PreviewBanner>Ce chantier et ses chiffres sont fictifs.</PreviewBanner>
      </View>

      <View style={{ paddingHorizontal: space.md }}>
        {tab === 'phases' ? (
          <Card style={{ padding: space.lg, gap: space.lg }}>
            {worksite.phases.map((phase) => (
              <View key={phase.label} style={{ gap: 6 }}>
                <View style={styles.between}>
                  <AppText style={{ fontWeight: '500' }}>{phase.label}</AppText>
                  <AppText variant="muted">{phase.progress} %</AppText>
                </View>
                <ProgressBar value={phase.progress} color={phase.progress >= 100 ? colors.success : colors.primary} />
              </View>
            ))}
          </Card>
        ) : (
          <Card style={{ padding: space.lg, gap: space.md }}>
            <AppText variant="small">Dépensé à ce jour</AppText>
            <AppText variant="heading">{formatAmount(worksite.spent)}</AppText>
            <AppText variant="muted">sur un budget de {formatAmount(worksite.budget)}</AppText>
            <ProgressBar value={percent(worksite.spent, worksite.budget)} color={colors.primary} />
          </Card>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  back: { position: 'absolute', top: space.md, left: space.md, width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  faceRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: -42 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: { width: '48.5%', borderRadius: radius.control, padding: space.md, gap: 2 },
  tab: { height: 48, paddingHorizontal: space.lg, justifyContent: 'center', borderBottomWidth: 3 },
  between: { flexDirection: 'row', justifyContent: 'space-between' },
});
