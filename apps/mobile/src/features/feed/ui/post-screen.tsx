import { Camera, Send } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COMMENTS, ME, POSTS, WORKSITES, type DemoComment } from '@/preview';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text } from '@/shared/theme/tokens';
import { relativeTime } from '@/shared/lib/format';
import { AppText, Avatar, Card, PreviewBanner, Screen } from '@/shared/ui/kit';
import { PostCard } from './post-card';

/**
 * A post and its conversation: bubbles, replies indented, and the box to write
 * at the bottom, above the keyboard. What is written stays until the screen closes.
 */
export function PostScreen({ id }: { id: string }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const post = POSTS.find((candidate) => candidate.id === id);
  const [liked, setLiked] = useState(false);
  const [written, setWritten] = useState<DemoComment[]>([]);
  const [draft, setDraft] = useState('');

  if (!post) {
    return (
      <Screen edges={['bottom']}>
        <AppText variant="title">Cette publication n&apos;existe pas.</AppText>
      </Screen>
    );
  }

  const comments = [...(COMMENTS[post.id] ?? []), ...written];
  const send = () => {
    const value = draft.trim();
    if (!value) {
      return;
    }
    setWritten((current) => [...current, { id: `new-${current.length}`, author: ME, minutesAgo: 0, text: value }]);
    setDraft('');
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <Screen>
        <PreviewBanner>Cette publication et ses commentaires sont fictifs.</PreviewBanner>
        <PostCard
          post={{ ...post, comments: comments.length }}
          worksiteName={WORKSITES.find((worksite) => worksite.id === post.worksiteId)?.name ?? ''}
          liked={liked}
          onToggleLike={() => setLiked((current) => !current)}
          onOpenWorksite={() => undefined}
        />
        <Card style={{ padding: space.lg, gap: space.md }}>
          <AppText variant="title">
            {comments.length} commentaire{comments.length > 1 ? 's' : ''}
          </AppText>
          {comments.map((comment) => (
            <View key={comment.id} style={[styles.comment, comment.reply && { marginStart: 44 }]}>
              <Avatar name={comment.author.name} tone={comment.author.tone} size={comment.reply ? 'sm' : 'md'} decorative />
              <View style={{ flex: 1, gap: 4 }}>
                <View style={[styles.bubble, { backgroundColor: colors.surfaceMuted }]}>
                  <AppText style={{ fontWeight: '700', fontSize: text.sm }}>{comment.author.name}</AppText>
                  <AppText>{comment.text}</AppText>
                </View>
                {comment.photoCaption && (
                  <View style={[styles.photo, { backgroundColor: colors.surfaceMuted }]}>
                    <Camera size={16} color={colors.fgMuted} />
                    <AppText variant="small">Photo : {comment.photoCaption}</AppText>
                  </View>
                )}
                <AppText variant="small" style={{ paddingHorizontal: space.md }}>
                  {relativeTime(comment.minutesAgo)}
                </AppText>
              </View>
            </View>
          ))}
        </Card>
      </Screen>
      {/* Clear of Android's buttons and the iPhone's home indicator. */}
      <View
        style={[
          styles.composer,
          { backgroundColor: colors.surfaceRaised, borderTopColor: colors.border, paddingBottom: space.md + insets.bottom },
        ]}
      >
        <Avatar name={ME.name} tone={ME.tone} size="sm" decorative />
        <TextInput
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={send}
          returnKeyType="send"
          placeholder="Écrire un commentaire…"
          placeholderTextColor={colors.fgSubtle}
          accessibilityLabel="Écrire un commentaire"
          style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.fg }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Envoyer"
          disabled={draft.trim() === ''}
          onPress={send}
          style={[styles.send, { backgroundColor: colors.primary, opacity: draft.trim() === '' ? 0.5 : 1 }]}
        >
          <Send size={18} color={colors.fgOnAccent} />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  comment: { flexDirection: 'row', gap: space.sm },
  bubble: { borderRadius: 18, paddingHorizontal: space.md, paddingVertical: space.sm },
  photo: { width: 180, height: 110, borderRadius: radius.control, alignItems: 'flex-end', flexDirection: 'row', gap: 6, padding: space.sm },
  composer: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderTopWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, minHeight: 44, borderRadius: radius.pill, paddingHorizontal: space.lg, fontSize: text.md },
  send: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
