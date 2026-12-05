import { router, Tabs } from 'expo-router';
import { Bell, HardHat, House, LayoutGrid, Plus, Users } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NOTIFICATIONS } from '@/preview';
import { useColors } from '@/shared/theme/use-colors';
import { unreadCount } from '@/features/notifications/model/notifications';

/** For the bell's badge, until the API counts them. */
const unread = unreadCount(NOTIFICATIONS);

/**
 * Five places under the thumb — the same tab bar as the web on a phone:
 * Accueil, Chantiers, « + », Équipe, Menu.
 *
 * The « + » is a tab only so it gets its slot in the middle: pressing it opens
 * the sheet (`/compose`) over whatever tab is showing, and never becomes the tab.
 */
export default function TabsLayout() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.fgMuted,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        // The height grows by the system's bottom inset — Android's three-button
        // bar, the iPhone's home indicator. A fixed 64 put the tabs *under* the
        // Android bar, where they could be seen and not pressed.
        tabBarStyle: {
          backgroundColor: colors.surfaceRaised,
          borderTopColor: colors.border,
          height: 64 + insets.bottom,
          paddingTop: 6,
          paddingBottom: insets.bottom,
        },
        headerStyle: { backgroundColor: colors.surfaceRaised },
        headerTitleStyle: { color: colors.fg, fontWeight: '700' },
        headerShadowVisible: false,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Accueil',
          headerTitle: () => <Text style={[styles.logo, { color: colors.primary }]}>chantia</Text>,
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Notifications, ${unread} nouvelles`}
              onPress={() => router.push('/notifications')}
              style={styles.bell}
            >
              <Bell size={20} color={colors.fg} />
              {unread > 0 && (
                <View style={[styles.badge, { backgroundColor: colors.danger }]}>
                  <Text style={styles.badgeText}>{unread}</Text>
                </View>
              )}
            </Pressable>
          ),
          tabBarIcon: ({ color }) => <House size={24} color={color} />,
        }}
      />
      <Tabs.Screen
        name="worksites"
        options={{ title: 'Chantiers', tabBarIcon: ({ color }) => <HardHat size={24} color={color} /> }}
      />
      <Tabs.Screen
        name="add"
        options={{
          title: 'Ajouter',
          tabBarButton: () => (
            <View style={styles.addSlot}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Ajouter"
                onPress={() => router.push('/compose')}
                style={[styles.add, { backgroundColor: colors.primary, borderColor: colors.surfaceRaised }]}
              >
                <Plus size={28} color={colors.fgOnAccent} strokeWidth={2.5} />
              </Pressable>
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="team"
        options={{ title: 'Équipe', tabBarIcon: ({ color }) => <Users size={24} color={color} /> }}
      />
      <Tabs.Screen
        name="menu"
        options={{ title: 'Menu', tabBarIcon: ({ color }) => <LayoutGrid size={24} color={color} /> }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  logo: { fontSize: 24, fontWeight: '800', letterSpacing: -0.5 },
  bell: { marginRight: 16, width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: 2, right: 2, minWidth: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  badgeText: { color: '#ffffff', fontSize: 11, fontWeight: '700' },
  addSlot: { flex: 1, alignItems: 'center' },
  add: { marginTop: -18, width: 58, height: 58, borderRadius: 29, borderWidth: 4, alignItems: 'center', justifyContent: 'center' },
});
