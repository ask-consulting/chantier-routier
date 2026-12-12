import { router, Tabs } from 'expo-router';
import { HardHat, House, LayoutGrid, Plus, Users } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { useColors } from '@/shared/theme/use-colors';
import { tabBarHeight } from '@/shared/ui/text-room';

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
  const { t } = useI18n();
  const { fontScale } = useWindowDimensions();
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
          // A larger text adds to its labels' line.
          height: tabBarHeight(fontScale, insets.bottom),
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
          title: t('tabs.home'),
          headerTitle: () => <Text style={[styles.logo, { color: colors.primary }]}>chantia</Text>,
          tabBarIcon: ({ color }) => <House size={24} color={color} />,
        }}
      />
      <Tabs.Screen
        name="worksites"
        options={{ title: t('tabs.worksites'), tabBarIcon: ({ color }) => <HardHat size={24} color={color} /> }}
      />
      <Tabs.Screen
        name="add"
        options={{
          title: t('tabs.add'),
          tabBarButton: () => (
            <View style={styles.addSlot}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('tabs.add')}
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
        options={{ title: t('tabs.team'), tabBarIcon: ({ color }) => <Users size={24} color={color} /> }}
      />
      <Tabs.Screen
        name="menu"
        options={{ title: t('tabs.menu'), tabBarIcon: ({ color }) => <LayoutGrid size={24} color={color} /> }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  logo: { fontSize: 24, fontWeight: '800', letterSpacing: -0.5 },
  addSlot: { flex: 1, alignItems: 'center' },
  add: { marginTop: -18, width: 58, height: 58, borderRadius: 29, borderWidth: 4, alignItems: 'center', justifyContent: 'center' },
});
