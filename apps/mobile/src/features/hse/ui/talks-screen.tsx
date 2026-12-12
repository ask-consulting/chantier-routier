import { isSafetyTalkTopic, Permission, type ISafetyTalk } from '@chantia/shared';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { dayLabel } from '@/features/activity/model/activity-text';
import { useSession } from '@/features/session/session-provider';
import { useNotKnown } from '@/features/session/ui/not-known';
import { useAllows } from '@/features/session/use-permission';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { space } from '@/shared/theme/tokens';
import { AppText, Badge, Button, Card, Screen } from '@/shared/ui/kit';
import { useSafetyTalks } from '../queries';
import { TalkSheet } from './event-photo';

/** A name or a text from the API, isolated: it never turns the sentence around it. */
const isolate = (text: string) => `\u2068${text}\u2069`;

/**
 * The worksite's safety talks (docs/36 §3), newest first, read online, kept
 * nowhere. Who attended is withheld without `timesheet:read` nor `hse:read`:
 * said « réservé », beside their count — never guessed.
 */
export function TalksScreen({ worksiteId }: { worksiteId: string }) {
  const { t } = useI18n();
  const { user } = useSession();
  const allows = useAllows();
  const may = allows(Permission.HSE_READ, worksiteId) || allows(Permission.HSE_REPORT, worksiteId);
  const talks = useSafetyTalks(user?.id ?? '', worksiteId, may);
  const [opened, setOpened] = useState<string | null>(null);
  const notKnown = useNotKnown();

  if (notKnown) {
    return notKnown;
  }
  if (!may) {
    return (
      <Screen>
        <AppText>{t('hse.talks.noAccess')}</AppText>
      </Screen>
    );
  }
  const items = talks.data?.pages.flatMap((page) => page.items);
  return (
    <Screen>
      {!allows(Permission.HSE_READ, worksiteId) && <AppText variant="muted">{t('hse.talks.ownOnly')}</AppText>}
      {items ? (
        items.length === 0 ? (
          <AppText>{t('hse.talks.none')}</AppText>
        ) : (
          items.map((talk) => <TalkRow key={talk.id} talk={talk} reads={allows(Permission.HSE_READ, worksiteId)} open={opened === talk.id} onToggle={() => setOpened(opened === talk.id ? null : talk.id)} />)
        )
      ) : talks.isError ? (
        <View style={{ gap: space.sm }}>
          <AppText>{t('hse.talks.failed')}</AppText>
          <Button onPress={() => void talks.refetch()}>{t('hse.talks.again')}</Button>
        </View>
      ) : (
        <AppText variant="muted">{t('hse.talks.loading')}</AppText>
      )}
      {talks.isFetchNextPageError && <AppText variant="muted">{t('hse.talks.moreFailed')}</AppText>}
      {talks.hasNextPage && (
        <Button disabled={talks.isFetchingNextPage} onPress={() => void talks.fetchNextPage()}>
          {t('hse.talks.more')}
        </Button>
      )}
    </Screen>
  );
}

function TalkRow({ talk, reads, open, onToggle }: { talk: ISafetyTalk; reads: boolean; open: boolean; onToggle(): void }) {
  const { t, locale } = useI18n();
  const { topic } = talk;
  // A code this phone does not know yet is another topic, never shown raw; none left once anonymised.
  const said = topic === null ? null : 'text' in topic ? isolate(topic.text) : t(isSafetyTalkTopic(topic.code) ? `hse.talk.topics.${topic.code}` : 'hse.talk.otherTopic');
  const day = dayLabel(talk.date, locale);
  // Someone attended every talk: none left means it was emptied at the end of keeping, never « nobody ».
  const count = talk.participantCount === 0 ? null : t('hse.talks.count', { count: talk.participantCount });
  const separator = t('hse.read.separator');
  return (
    <Card style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[day, said, count].filter((part) => part !== null).join(separator)}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={styles.head}
      >
        <AppText style={{ fontWeight: '700' }}>{day}</AppText>
        {said !== null && <AppText style={styles.topic}>{said}</AppText>}
        {count !== null && <Badge>{count}</Badge>}
      </Pressable>
      {open && (
        <View style={{ gap: space.xs }}>
          {(topic === null || count === null) && <AppText>{t('hse.read.anonymised')}</AppText>}
          {count !== null && (
            <AppText>{t('hse.talks.who', { names: talk.participants === null ? t('hse.read.reserved') : talk.participants.map(({ name }) => isolate(name)).join(separator) })}</AppText>
          )}
          {talk.notes !== null && <AppText>{t('hse.talks.notes', { text: isolate(talk.notes) })}</AppText>}
          {/* The right asked again here: a list read before it fell still says there is one. */}
          {reads && talk.hasSheet === true && <TalkSheet worksiteId={talk.worksiteId} talkId={talk.id} />}
          {talk.ledByLabel !== null && <AppText variant="muted">{t('hse.talks.ledBy', { name: isolate(talk.ledByLabel) })}</AppText>}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.sm },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, minHeight: 44 },
  topic: { flexShrink: 1 },
});
