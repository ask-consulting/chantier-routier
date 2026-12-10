import type { IMyWorksite } from '@chantia/shared';
import { router } from 'expo-router';
import { HardHat, Users } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { NetworkError } from '@/shared/api/http-client';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text } from '@/shared/theme/tokens';
import { toneFor } from '@/shared/lib/format';
import { AppText, Avatar, Badge, Button, Card, Chip, Cover, Notice, Screen } from '@/shared/ui/kit';
import { keptSaid } from '@/features/journal/model/day';
import { currentPhaseIndex, filterWorksites, HEALTH_TONE, sortByRisk, type HealthFilter } from '../model/worksites';
import { useWorksites } from '../queries';

const FILTERS: HealthFilter[] = ['all', 'late', 'control', 'ok'];

/** The phases as a strip of segments: done, under way (red when late), to come. */
export function PhaseStrip({ worksite }: { worksite: IMyWorksite }) {
  const colors = useColors();
  const current = currentPhaseIndex(worksite);
  return (
    <View style={{ flexDirection: 'row', gap: 3 }} importantForAccessibility="no-hide-descendants">
      {worksite.phases.map((phase, index) => (
        <View
          key={`${index}-${phase.label}`}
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

function WorksiteCard({ worksite }: { worksite: IMyWorksite }) {
  const colors = useColors();
  const { t } = useI18n();
  const tone = toneFor(worksite.id);
  const current = currentPhaseIndex(worksite);
  const phase = worksite.phases[current];
  const next = worksite.nextSteps[0];
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t('worksites.open', { name: worksite.name })}
      onPress={() => router.push(`/worksites/${worksite.id}`)}
    >
      <Card>
        <Cover tone={tone} height={92}>
          <View style={{ position: 'absolute', top: space.md, start: space.md }}>
            <Badge tone={HEALTH_TONE[worksite.health]}>{t(`worksites.health.${worksite.health}`)}</Badge>
          </View>
          <HardHat size={52} color={colors.fg} style={{ position: 'absolute', end: space.lg, top: space.md, opacity: 0.12 }} />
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
              {worksite.client ? `${worksite.code} · ${worksite.client}` : worksite.code}
            </AppText>
          </View>
          {phase ? (
            <>
              <PhaseStrip worksite={worksite} />
              <AppText variant="small">
                {t('worksites.phaseOf', { current: current + 1, total: worksite.phases.length, label: phase.label })}
              </AppText>
            </>
          ) : (
            <AppText variant="small">{t('worksites.noPlanning')}</AppText>
          )}
          <View style={[styles.footer, { borderTopColor: colors.border }]}>
            <AppText variant="muted" numberOfLines={1} style={{ flex: 1 }}>
              {next ? (
                <>
                  {next.plannedStart ? (
                    <AppText variant="muted" style={{ color: colors.fg, fontWeight: '600' }}>
                      {`${next.plannedStart} · `}
                    </AppText>
                  ) : null}
                  {next.label}
                </>
              ) : (
                t('worksites.nothingPlanned')
              )}
            </AppText>
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
              accessible
              accessibilityLabel={t('worksites.members', { count: worksite.memberCount })}
            >
              <Users size={14} color={colors.fgMuted} />
              <AppText variant="muted">{worksite.memberCount}</AppText>
            </View>
          </View>
        </View>
      </Card>
    </Pressable>
  );
}

/** The « Chantiers » tab: one card per worksite the person is on, the ones at risk first. */
export function WorksitesScreen() {
  const { user } = useSession();
  return user ? <WorksitesOf accountId={user.id} /> : null;
}

function WorksitesOf({ accountId }: { accountId: string }) {
  const colors = useColors();
  const { t, locale } = useI18n();
  const read = useWorksites(accountId);
  const [filter, setFilter] = useState<HealthFilter>('all');
  const [search, setSearch] = useState('');

  if (read.isPending) {
    return (
      <Screen>
        <AppText variant="muted">{t('worksites.loading')}</AppText>
      </Screen>
    );
  }
  if (read.isError) {
    return (
      <Screen>
        <AppText variant="muted">{read.error instanceof NetworkError ? t('worksites.offline') : t('worksites.failed')}</AppText>
        <Button onPress={() => void read.refetch()}>{t('worksites.retry')}</Button>
      </Screen>
    );
  }

  const all = read.data.value;
  const shown = filterWorksites(sortByRisk(all), filter, search);
  const count = (key: HealthFilter) => (key === 'all' ? all.length : all.filter((worksite) => worksite.health === key).length);

  return (
    <Screen>
      {read.data.keptAt !== null && <Notice>{keptSaid(t, 'worksites', read.data.keptAt, locale)}</Notice>}
      {all.length === 0 ? (
        <Card style={{ padding: space.xl }}>
          <AppText variant="muted" style={{ textAlign: 'center' }}>
            {t('worksites.none')}
          </AppText>
        </Card>
      ) : (
        <>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder={t('worksites.search')}
            placeholderTextColor={colors.fgSubtle}
            accessibilityLabel={t('worksites.search')}
            style={[styles.search, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderStrong, color: colors.fg }]}
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
            {FILTERS.map((key) => (
              <Chip key={key} on={filter === key} label={t(`worksites.filter.${key}`, { count: count(key) })} onPress={() => setFilter(key)} />
            ))}
          </ScrollView>
          {shown.length === 0 ? (
            <Card style={{ padding: space.xl }}>
              <AppText variant="muted" style={{ textAlign: 'center' }}>
                {t('worksites.noMatch')}
              </AppText>
            </Card>
          ) : (
            shown.map((worksite) => <WorksiteCard key={worksite.id} worksite={worksite} />)
          )}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  faceRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: -30 },
  footer: { flexDirection: 'row', alignItems: 'center', gap: space.md, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md },
  search: {
    minHeight: 44,
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.md,
    fontSize: text.md,
    textAlign: 'auto',
  },
});
