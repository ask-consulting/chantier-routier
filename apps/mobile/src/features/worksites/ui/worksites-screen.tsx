import { router } from 'expo-router';
import { HardHat, Users } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { WORKSITES, type DemoWorksite } from '@/preview';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text } from '@/shared/theme/tokens';
import { toneFor } from '@/shared/lib/format';
import { AppText, Avatar, Badge, Card, Chip, Cover, PreviewBanner, Screen } from '@/shared/ui/kit';
import {
  currentPhaseIndex,
  filterWorksites,
  HEALTH_LABEL,
  HEALTH_TONE,
  sortByRisk,
  type HealthFilter,
} from '../model/worksites';

const FILTERS: HealthFilter[] = ['all', 'late', 'control', 'ok'];

/** The phases as a strip of segments: done, under way (red when late), to come. */
export function PhaseStrip({ worksite }: { worksite: DemoWorksite }) {
  const colors = useColors();
  const current = currentPhaseIndex(worksite);
  return (
    <View style={{ flexDirection: 'row', gap: 3 }} importantForAccessibility="no-hide-descendants">
      {worksite.phases.map((phase, index) => (
        <View
          key={phase.label}
          style={{
            flex: 1,
            height: 6,
            borderRadius: 3,
            backgroundColor:
              phase.progress >= 100
                ? colors.primary
                : index === current
                  ? worksite.health === 'late'
                    ? colors.danger
                    : colors.primary
                  : colors.surfaceMuted,
          }}
        />
      ))}
    </View>
  );
}

function WorksiteCard({ worksite }: { worksite: DemoWorksite }) {
  const colors = useColors();
  const tone = toneFor(worksite.id);
  const current = currentPhaseIndex(worksite);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Ouvrir ${worksite.name}`}
      onPress={() => router.push(`/worksites/${worksite.id}`)}
    >
      <Card>
        <Cover tone={tone} height={92}>
          <View style={{ position: 'absolute', top: space.md, left: space.md }}>
            <Badge tone={HEALTH_TONE[worksite.health]}>{HEALTH_LABEL[worksite.health]}</Badge>
          </View>
          <HardHat size={52} color={colors.fg} style={{ position: 'absolute', right: space.lg, top: space.md, opacity: 0.12 }} />
        </Cover>
        <View style={{ padding: space.lg, paddingTop: 0, gap: space.md }}>
          <View style={styles.faceRow}>
            <Avatar
              name={worksite.name}
              tone={tone}
              size="lg"
              decorative
              style={{ width: 64, height: 64, borderRadius: 32, borderWidth: 4, borderColor: colors.surfaceRaised }}
            />
            <AppText style={{ fontSize: text.xxl, fontWeight: '700' }}>{worksite.progress} %</AppText>
          </View>
          <View>
            <AppText variant="title" numberOfLines={1}>
              {worksite.name}
            </AppText>
            <AppText variant="muted" numberOfLines={1}>
              {worksite.code} · {worksite.client}
            </AppText>
          </View>
          <PhaseStrip worksite={worksite} />
          <AppText variant="small">
            Phase {current + 1} sur {worksite.phases.length} · {worksite.phases[current]?.label}
          </AppText>
          <View style={[styles.footer, { borderTopColor: colors.border }]}>
            <AppText variant="muted" numberOfLines={1} style={{ flex: 1 }}>
              {worksite.next ? (
                <>
                  <AppText variant="muted" style={{ color: colors.fg, fontWeight: '600' }}>
                    {worksite.next.date}
                  </AppText>
                  {` · ${worksite.next.label}`}
                </>
              ) : (
                'Rien de prévu'
              )}
            </AppText>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Users size={14} color={colors.fgMuted} />
              <AppText variant="muted">{worksite.memberCount}</AppText>
            </View>
          </View>
        </View>
      </Card>
    </Pressable>
  );
}

/** The « Chantiers » tab: one card per worksite, the ones at risk first. */
export function WorksitesScreen() {
  const colors = useColors();
  const [filter, setFilter] = useState<HealthFilter>('all');
  const [search, setSearch] = useState('');
  const shown = filterWorksites(sortByRisk(WORKSITES), filter, search);
  const count = (key: HealthFilter) =>
    key === 'all' ? WORKSITES.length : WORKSITES.filter((worksite) => worksite.health === key).length;

  return (
    <Screen>
      <PreviewBanner>Ces chantiers sont fictifs, en attendant l&apos;API.</PreviewBanner>
      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Rechercher un chantier"
        placeholderTextColor={colors.fgSubtle}
        accessibilityLabel="Rechercher un chantier"
        style={[styles.search, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderStrong, color: colors.fg }]}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
        {FILTERS.map((key) => (
          <Chip
            key={key}
            on={filter === key}
            label={`${key === 'all' ? 'Tous' : HEALTH_LABEL[key]} · ${count(key)}`}
            onPress={() => setFilter(key)}
          />
        ))}
      </ScrollView>
      {shown.length === 0 ? (
        <Card style={{ padding: space.xl }}>
          <AppText variant="muted" style={{ textAlign: 'center' }}>
            Aucun chantier ne correspond à cette recherche.
          </AppText>
        </Card>
      ) : (
        shown.map((worksite) => <WorksiteCard key={worksite.id} worksite={worksite} />)
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  faceRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: -30 },
  footer: { flexDirection: 'row', alignItems: 'center', gap: space.md, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md },
  search: { height: 44, borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.md, fontSize: text.md },
});
