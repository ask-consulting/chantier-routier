import { Camera, Heart, MessageCircle, TriangleAlert, Truck } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import type { DemoPost } from '@/preview';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space } from '@/shared/theme/tokens';
import { percent, relativeTime } from '@/shared/lib/format';
import { AppText, Avatar, Card, ProgressBar } from '@/shared/ui/kit';
import { likeCount } from '../model/feed';

/**
 * One post: who, where, when, what — then whatever the post carries. Four
 * kinds, one card, as on the web.
 */
export function PostCard({
  post,
  worksiteName,
  liked,
  onToggleLike,
  onOpenWorksite,
  onComment,
}: {
  post: DemoPost;
  worksiteName: string;
  liked: boolean;
  onToggleLike: () => void;
  onOpenWorksite: () => void;
  /** Opens the conversation. Absent on the post's own page, where it already is. */
  onComment?: () => void;
}) {
  const colors = useColors();
  return (
    <Card>
      <View style={styles.header}>
        <Avatar name={post.author.name} tone={post.author.tone} decorative />
        <View style={{ flex: 1 }}>
          <AppText variant="title">{post.author.name}</AppText>
          <View style={styles.row}>
            <Pressable accessibilityRole="link" onPress={onOpenWorksite} hitSlop={8}>
              <AppText variant="muted" style={{ color: colors.primary, fontWeight: '600' }}>
                {worksiteName}
              </AppText>
            </Pressable>
            <AppText variant="muted"> · {relativeTime(post.minutesAgo)}</AppText>
          </View>
        </View>
      </View>

      {post.kind === 'alert' && (
        <View style={[styles.box, { backgroundColor: colors.dangerSubtle, flexDirection: 'row', gap: space.sm }]}>
          <TriangleAlert size={18} color={colors.dangerOnSubtle} />
          <AppText style={{ color: colors.dangerOnSubtle, fontWeight: '600', flex: 1 }}>{post.title}</AppText>
        </View>
      )}

      <AppText style={styles.text}>{post.text}</AppText>

      {post.kind === 'photo' && (
        // A grey placeholder, labelled: no photos are stored yet.
        <View style={[styles.photo, { backgroundColor: colors.surfaceMuted }]}>
          <Camera size={30} color={colors.fgMuted} />
          <AppText variant="muted">Photo : {post.photoCaption}</AppText>
        </View>
      )}

      {post.kind === 'attendance' && (
        <View style={[styles.box, styles.between, { backgroundColor: colors.primarySubtle }]}>
          <AppText style={{ color: colors.primaryOnSubtle, fontWeight: '600' }}>Pointage du matin</AppText>
          <View style={{ alignItems: 'flex-end' }}>
            <AppText style={{ color: colors.primaryOnSubtle, fontWeight: '700', fontSize: 20 }}>
              {post.present} / {post.expected}
            </AppText>
            <AppText variant="small" style={{ color: colors.primaryOnSubtle }}>
              présents
            </AppText>
          </View>
        </View>
      )}

      {post.kind === 'delivery' && (
        <View style={[styles.box, { backgroundColor: colors.signalSubtle, gap: space.sm }]}>
          <View style={[styles.row, { gap: space.sm }]}>
            <Truck size={20} color={colors.signalOnSubtle} />
            <AppText style={{ color: colors.signalOnSubtle, fontWeight: '600', flex: 1 }}>
              {post.material} : {post.received} {post.unit} reçues sur {post.planned} {post.unit} prévues
            </AppText>
          </View>
          <ProgressBar value={percent(post.received, post.planned)} color={colors.signal} track={colors.surfaceRaised} />
        </View>
      )}

      <View style={[styles.between, { paddingHorizontal: space.lg, paddingTop: space.md }]}>
        <AppText variant="muted">{likeCount(post, liked)} J&apos;aime</AppText>
        <AppText variant="muted">
          {post.comments} commentaire{post.comments > 1 ? 's' : ''}
        </AppText>
      </View>

      <View style={[styles.actions, { borderTopColor: colors.border }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: liked }}
          onPress={onToggleLike}
          style={styles.action}
        >
          <Heart size={20} color={liked ? colors.primary : colors.fgMuted} fill={liked ? colors.primary : 'none'} />
          <AppText style={{ color: liked ? colors.primary : colors.fgMuted, fontWeight: '600' }}>J&apos;aime</AppText>
        </Pressable>
        {onComment && (
          <Pressable accessibilityRole="button" onPress={onComment} style={styles.action}>
            <MessageCircle size={20} color={colors.fgMuted} />
            <AppText style={{ color: colors.fgMuted, fontWeight: '600' }}>Commenter</AppText>
          </Pressable>
        )}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, paddingBottom: space.md },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  text: { paddingHorizontal: space.lg, paddingBottom: space.md },
  box: { marginHorizontal: space.lg, marginBottom: space.md, padding: space.md, borderRadius: radius.control },
  photo: { height: 220, alignItems: 'center', justifyContent: 'center', gap: space.sm },
  actions: {
    flexDirection: 'row',
    marginHorizontal: space.lg,
    marginTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  action: { flex: 1, minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm },
});
