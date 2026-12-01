import { Bell, BrickWall, Handshake, Mail, Truck, Wallet } from 'lucide-react-native';
import { router } from 'expo-router';
import { Pressable, StyleSheet, useColorScheme, View } from 'react-native';
import { ME } from '@/demo';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space } from '@/shared/theme/tokens';
import { AppText, Avatar, Badge, Card, Screen } from '@/shared/ui/kit';

/**
 * The « Menu » tab: who you are, every other section as a tile, the settings.
 *
 * The sections exist on the web; on the phone, those without a screen yet are
 * tiles marked « Bientôt », so the menu already shows the whole product.
 */
const SECTIONS: { label: string; Icon: typeof Bell; href?: '/notifications' }[] = [
  { label: 'Notifications', Icon: Bell, href: '/notifications' },
  { label: 'Clients', Icon: Handshake },
  { label: 'Parc matériel', Icon: Truck },
  { label: 'Matières', Icon: BrickWall },
  { label: 'Coûts et paie', Icon: Wallet },
  { label: 'Invitations', Icon: Mail },
];

export default function MenuScreen() {
  const colors = useColors();
  const scheme = useColorScheme();
  return (
    <Screen>
      <Card style={styles.me}>
        <Avatar name={ME.name} tone={ME.tone} size="lg" decorative />
        <View>
          <AppText variant="title">{ME.name}</AppText>
          <AppText variant="muted">{ME.role} · exemple</AppText>
        </View>
      </Card>
      <View style={styles.grid}>
        {SECTIONS.map(({ label, Icon, href }) => (
          <Pressable
            key={label}
            accessibilityRole={href ? 'link' : undefined}
            accessibilityLabel={href ? label : `${label}, bientôt`}
            disabled={!href}
            onPress={() => href && router.push(href)}
            style={[styles.tile, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}
          >
            <Icon size={24} color={colors.primary} />
            <AppText style={{ fontWeight: '700' }}>{label}</AppText>
            {!href && <Badge>Bientôt</Badge>}
          </Pressable>
        ))}
      </View>
      <Card style={{ padding: space.lg, gap: space.sm }}>
        <AppText variant="title">Réglages</AppText>
        <View style={styles.between}>
          <AppText variant="muted">Langue</AppText>
          <AppText>Français</AppText>
        </View>
        <View style={styles.between}>
          <AppText variant="muted">Thème</AppText>
          <AppText>{scheme === 'dark' ? 'Sombre' : 'Clair'}, comme le téléphone</AppText>
        </View>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  me: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: { width: '48.5%', minHeight: 104, padding: space.md, borderRadius: radius.surface, borderWidth: StyleSheet.hairlineWidth, gap: space.sm, justifyContent: 'space-between' },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
