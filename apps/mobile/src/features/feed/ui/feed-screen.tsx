import { router } from 'expo-router';
import { Camera, Receipt, UserCheck, X } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { ME, POSTS, WORKSITES } from '@/preview';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space } from '@/shared/theme/tokens';
import { toneFor } from '@/shared/lib/format';
import { AppText, Avatar, Card, PreviewBanner, Screen } from '@/shared/ui/kit';
import { toggled } from '@/shared/lib/sets';
import { postsFor } from '../model/feed';
import { PostCard } from './post-card';

/**
 * The home tab: a row of round worksites, a box to post into, then the posts.
 * A bubble narrows the feed to one worksite; tapping it again widens it back.
 */
export function FeedScreen({ header }: { header?: ReactNode } = {}) {
  const colors = useColors();
  const [worksiteId, setWorksiteId] = useState<string | null>(null);
  const [liked, setLiked] = useState<ReadonlySet<string>>(() => new Set());

  const posts = postsFor(POSTS, worksiteId);
  const selected = WORKSITES.find((worksite) => worksite.id === worksiteId);
  const nameOf = (id: string) => WORKSITES.find((worksite) => worksite.id === id)?.name ?? '';
  const compose = () => router.push('/compose');

  return (
    <Screen>
      {header}
      <PreviewBanner>Ces publications sont fictives, en attendant l&apos;API.</PreviewBanner>

      <Card>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.bubbles}>
          {WORKSITES.map((worksite) => {
            const on = worksite.id === worksiteId;
            return (
              <Pressable
                key={worksite.id}
                accessibilityRole="button"
                accessibilityLabel={worksite.name}
                accessibilityState={{ selected: on }}
                onPress={() => setWorksiteId(on ? null : worksite.id)}
                style={styles.bubble}
              >
                <View
                  style={[
                    styles.ring,
                    { borderColor: on || worksite.fresh ? colors.primary : colors.borderStrong, opacity: on ? 1 : 0.9 },
                  ]}
                >
                  <Avatar name={worksite.name} label={worksite.code.slice(0, 2)} tone={toneFor(worksite.id)} size="lg" decorative style={{ width: 58, height: 58, borderRadius: 29 }} />
                </View>
                <AppText variant="small" numberOfLines={1} style={{ fontWeight: on ? '700' : '400', color: on ? colors.fg : colors.fgMuted }}>
                  {worksite.short}
                </AppText>
              </Pressable>
            );
          })}
        </ScrollView>
      </Card>

      <Card style={{ padding: space.lg, gap: space.md }}>
        <View style={styles.composer}>
          <Avatar name={ME.name} tone={ME.tone} decorative />
          <Pressable
            accessibilityRole="button"
            onPress={compose}
            style={[styles.input, { borderColor: colors.borderStrong, backgroundColor: colors.surface }]}
          >
            <AppText variant="muted" numberOfLines={1}>
              Quoi de neuf sur le chantier ?
            </AppText>
          </Pressable>
        </View>
        <View style={styles.shortcuts}>
          {[
            { label: 'Photo', Icon: Camera, color: colors.success },
            { label: 'Pointage', Icon: UserCheck, color: colors.primary },
            { label: 'Dépense', Icon: Receipt, color: colors.signalOnSubtle },
          ].map(({ label, Icon, color }) => (
            <Pressable
              key={label}
              accessibilityRole="button"
              onPress={() => router.push(label === 'Pointage' ? '/team' : label === 'Photo' ? '/publish' : '/expense')}
              style={[styles.shortcut, { backgroundColor: colors.surfaceMuted }]}
            >
              <Icon size={16} color={color} />
              <AppText variant="muted" style={{ color: colors.fg, fontWeight: '600' }}>
                {label}
              </AppText>
            </Pressable>
          ))}
        </View>
      </Card>

      {selected && (
        <View style={styles.filter}>
          <AppText variant="muted">Seulement :</AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Voir tous les chantiers"
            onPress={() => setWorksiteId(null)}
            style={[styles.pill, { backgroundColor: colors.primarySubtle }]}
          >
            <AppText variant="muted" style={{ color: colors.primaryOnSubtle, fontWeight: '700' }}>
              {selected.name}
            </AppText>
            <X size={14} color={colors.primaryOnSubtle} />
          </Pressable>
        </View>
      )}

      {posts.length === 0 ? (
        <Card style={{ padding: space.xl }}>
          <AppText variant="muted" style={{ textAlign: 'center' }}>
            Rien de publié sur ce chantier pour l&apos;instant.
          </AppText>
        </Card>
      ) : (
        posts.map((post) => (
          <PostCard
            key={post.id}
            post={post}
            worksiteName={nameOf(post.worksiteId)}
            liked={liked.has(post.id)}
            onToggleLike={() => setLiked((current) => toggled(current, post.id))}
            onOpenWorksite={() => setWorksiteId(post.worksiteId)}
            onComment={() => router.push(`/posts/${post.id}`)}
          />
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  bubbles: { paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.lg },
  bubble: { width: 72, alignItems: 'center', gap: 6 },
  ring: { width: 68, height: 68, borderRadius: 34, borderWidth: 3, alignItems: 'center', justifyContent: 'center' },
  composer: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  input: { flex: 1, minHeight: 44, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, justifyContent: 'center', paddingHorizontal: space.lg },
  shortcuts: { flexDirection: 'row', gap: space.sm },
  shortcut: { flex: 1, minHeight: 44, borderRadius: radius.control, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  filter: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.pill },
});
