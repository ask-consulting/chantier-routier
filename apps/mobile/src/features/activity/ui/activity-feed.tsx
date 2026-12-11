import { knownActivity, type IActivityItem } from '@chantia/shared';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { useColors } from '@/shared/theme/use-colors';
import { space } from '@/shared/theme/tokens';
import { AppText, Avatar, Button, Card } from '@/shared/ui/kit';
import { useActivity, useRefreshActivity } from '../api';
import { activityLine, dayLabel, deliveryWords, groupDeliveries, momentLabel } from '../model/activity-text';

/**
 * What happened on the worksite, newest first (docs/26). The API says who
 * sees what; each event is worded from its kind and its params — a kind this
 * app does not know yet, or params off the contract, are skipped, never shown
 * half (`knownActivity`). Read online only, and again only on « Actualiser ».
 */
export function ActivityFeed({ accountId, worksiteId }: { accountId: string; worksiteId: string }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const online = useOnline();
  const feed = useActivity(accountId, worksiteId);
  const refresh = useRefreshActivity(accountId, worksiteId);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);

  // A kind this phone has no words for yet is skipped, like one off the contract (docs/26).
  const items = (feed.data?.pages ?? [])
    .flatMap((page) => page.items.map(knownActivity).filter((item): item is IActivityItem => item !== null))
    .flatMap((item) => {
      const line = activityLine(item, locale, t);
      return line === null ? [] : [{ item, line }];
    });
  const since = feed.data?.pages[0]?.trackedSince;

  const onRefresh = async () => {
    setRefreshing(true);
    setRefreshFailed(false);
    try {
      await refresh();
    } catch {
      setRefreshFailed(true);
    } finally {
      setRefreshing(false);
    }
  };

  if (!feed.data) {
    const said = !online ? 'activity.online' : feed.isError ? 'activity.failed' : 'activity.loading';
    return (
      <Card style={styles.card}>
        <AppText variant="muted">{t(said)}</AppText>
        {online && feed.isError ? <Button onPress={() => void feed.refetch()}>{t('activity.retry')}</Button> : null}
      </Card>
    );
  }
  return (
    <Card style={styles.card}>
      {since ? <AppText variant="small">{t('activity.trackedSince', { day: dayLabel(since, locale) })}</AppText> : null}
      <Button disabled={!online || refreshing} onPress={() => void onRefresh()}>
        {t('activity.refresh')}
      </Button>
      {refreshFailed ? <AppText variant="muted">{t('activity.failed')}</AppText> : null}
      {items.length === 0 && !feed.hasNextPage ? <AppText variant="muted">{t('activity.none')}</AppText> : null}
      {groupDeliveries(items).map((entry) => {
        // The first line of a block keys it, and says who and when: once for the whole delivery (as the web).
        const { item } = entry.kind === 'one' ? entry.row : entry.rows[0]!;
        // « Chantia » for an event nobody signed; « an account » for one named by nothing — never a blank (the web's rule, #597).
        const who = item.actor === null ? t('activity.system') : item.actor.label.trim() === '' ? t('activity.anAccount') : item.actor.label;
        const block = entry.kind === 'delivery' ? deliveryWords(entry.rows.map((row) => row.item), locale, t) : null;
        return (
          <View key={item.id} style={[styles.row, { borderTopColor: colors.border }]}>
            <Avatar name={who} size="sm" decorative />
            <View style={styles.text}>
              {entry.kind === 'one' ? (
                <AppText>{entry.row.line}</AppText>
              ) : (
                <>
                  <AppText>{block!.title}</AppText>
                  {block!.lines.map((said, index) => (
                    <AppText key={entry.rows[index]!.item.id}>{`\u2022 ${said}`}</AppText>
                  ))}
                </>
              )}
              <AppText variant="small">{`\u2068${who}\u2069 · ${momentLabel(item.occurredAt, locale)}`}</AppText>
            </View>
          </View>
        );
      })}
      {feed.hasNextPage ? (
        <Button disabled={!online || feed.isFetchingNextPage} onPress={() => void feed.fetchNextPage()}>
          {t('activity.more')}
        </Button>
      ) : items.length > 0 ? (
        <AppText variant="small">{t('activity.end')}</AppText>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.md },
  row: { flexDirection: 'row', gap: space.md, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth },
  text: { flex: 1, gap: 2 },
});
