import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { NOTIFICATIONS, type DemoNotification } from '@/preview';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space } from '@/shared/theme/tokens';
import { relativeTime } from '@/shared/lib/format';
import { AppText, Avatar, Card, Chip, PreviewBanner, Screen } from '@/shared/ui/kit';
import {
  FILTER_LABELS,
  filterNotifications,
  markRead,
  splitByRead,
  type NotificationFilter,
} from '../model/notifications';

/**
 * Notifications, unread first on a tinted row with a dot. Each opens what it
 * is about and is then read; the ones that ask for something carry a button.
 */
export function NotificationsScreen() {
  const colors = useColors();
  const [items, setItems] = useState<DemoNotification[]>(() => [...NOTIFICATIONS]);
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const { unread, read } = splitByRead(filterNotifications(items, filter));

  const row = (item: DemoNotification) => (
    <Pressable
      key={item.id}
      accessibilityRole="link"
      accessibilityLabel={`${item.who} ${item.text}${item.read ? '' : ', non lue'}`}
      onPress={() => {
        setItems((current) => markRead(current, item.id));
        router.push(item.href as Href);
      }}
      style={[styles.row, !item.read && { backgroundColor: colors.primarySubtle }]}
    >
      <Avatar name={item.who} tone={item.tone} size="lg" decorative />
      <View style={{ flex: 1, gap: 4 }}>
        <AppText>
          <AppText style={{ fontWeight: '700' }}>{item.who}</AppText> {item.text}
        </AppText>
        <AppText variant="small" style={!item.read ? { color: colors.primaryOnSubtle, fontWeight: '600' } : undefined}>
          {relativeTime(item.minutesAgo)}
        </AppText>
        {item.action && (
          <View style={[styles.action, { backgroundColor: colors.primary }]}>
            <AppText variant="muted" style={{ color: colors.fgOnAccent, fontWeight: '700' }}>
              {item.action}
            </AppText>
          </View>
        )}
      </View>
      {!item.read && <View style={[styles.dot, { backgroundColor: colors.primary }]} />}
    </Pressable>
  );

  return (
    <Screen edges={['bottom']}>
      {/* « Tout lu » on its own line: beside three chips it ran off a 360 px screen. */}
      <View style={styles.bar}>
        <View style={{ flex: 1 }}>
          <PreviewBanner>Ces notifications sont fictives.</PreviewBanner>
        </View>
        <Pressable
          accessibilityRole="button"
          disabled={unread.length === 0}
          onPress={() => setItems((current) => markRead(current))}
          hitSlop={8}
        >
          <AppText variant="muted" style={{ color: unread.length === 0 ? colors.fgSubtle : colors.primary, fontWeight: '700' }}>
            Tout lu
          </AppText>
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {(Object.keys(FILTER_LABELS) as NotificationFilter[]).map((key) => (
          <Chip key={key} on={filter === key} label={FILTER_LABELS[key]} onPress={() => setFilter(key)} />
        ))}
      </View>
      {unread.length + read.length === 0 ? (
        <Card style={{ padding: space.xl }}>
          <AppText variant="muted" style={{ textAlign: 'center' }}>
            Rien ici pour l&apos;instant.
          </AppText>
        </Card>
      ) : (
        <Card style={{ paddingVertical: space.xs }}>
          {unread.length > 0 && <AppText variant="title" style={styles.heading}>Nouvelles</AppText>}
          {unread.map(row)}
          {read.length > 0 && <AppText variant="title" style={styles.heading}>Plus tôt</AppText>}
          {read.map(row)}
        </Card>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  heading: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xs },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md },
  action: { alignSelf: 'flex-start', marginTop: 4, minHeight: 32, paddingVertical: space.xs, paddingHorizontal: space.md, borderRadius: radius.control, justifyContent: 'center' },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 18 },
});
