import { Bell, BrickWall, ChevronRight, Handshake, Mail, Truck, Wallet } from 'lucide-react-native';
import { router } from 'expo-router';
import { useState } from 'react';
import { I18nManager, Pressable, StyleSheet, useColorScheme, View } from 'react-native';
import { Permission } from '@chantia/shared';
import { ACTIVITY_FEED_READY } from '@/features/activity/ready';
import { useSession } from '@/features/session/session-provider';
import { usePermission } from '@/features/session/use-permission';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { CompanySwitcher } from '@/features/session/ui/company-switcher';
import { usePendingWrites } from '@/shared/offline/outbox';
import { usePendingRows } from '@/shared/offline/pending-rows';
import { UnsentConfirm } from '@/shared/offline/unsent-confirm';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space } from '@/shared/theme/tokens';
import { AppText, Avatar, Badge, Button, Card, Screen } from '@/shared/ui/kit';

/**
 * The « Menu » tab: who you are, every other section as a tile, the settings.
 *
 * The sections exist on the web; on the phone, those without a screen yet are
 * tiles marked « Bientôt », so the menu already shows the whole product.
 */
const SECTIONS: { label: string; Icon: typeof Bell; href?: '/notifications' | '/site-equipment' | '/site-materials' | '/site-costs' | '/clients'; needs?: Permission }[] = [
  { label: 'menu.notifications', Icon: Bell, href: '/notifications' },
  // The company's clients and whom to call there, read only, online only — client:read.
  { label: 'menu.clients', Icon: Handshake, href: '/clients', needs: Permission.CLIENT_READ },
  // The machines on a worksite, read only — with the fleet's right (docs/02 §3.9).
  { label: 'menu.equipment', Icon: Truck, href: '/site-equipment', needs: Permission.EQUIPMENT_READ },
  // What the worksite's tasks plan of each material, read only, never a price.
  { label: 'menu.materials', Icon: BrickWall, href: '/site-materials', needs: Permission.WORKSITE_READ },
  // What a worksite costs against its budget, online only — budget:read on the worksite chosen.
  { label: 'menu.costs', Icon: Wallet, href: '/site-costs', needs: Permission.BUDGET_READ },
  { label: 'menu.invitations', Icon: Mail },
];

export default function MenuScreen() {
  const colors = useColors();
  const scheme = useColorScheme();
  const { user, signOut, switching } = useSession();
  const { t } = useI18n();
  const unsent = usePendingWrites();
  // Refusals included: they wait for the person, not for the network.
  const pending = usePendingRows().length;
  const [confirming, setConfirming] = useState(false);
  const seesFleet = usePermission(Permission.EQUIPMENT_READ);
  const seesWorksites = usePermission(Permission.WORKSITE_READ);
  const seesBudgets = usePermission(Permission.BUDGET_READ);
  const seesClients = usePermission(Permission.CLIENT_READ);
  const offered = (needs?: Permission) =>
    needs === undefined ||
    (needs === Permission.EQUIPMENT_READ && seesFleet) ||
    (needs === Permission.WORKSITE_READ && seesWorksites) ||
    (needs === Permission.BUDGET_READ && seesBudgets) ||
    (needs === Permission.CLIENT_READ && seesClients);
  const name = user ? `${user.firstName} ${user.lastName}`.trim() : '';
  return (
    <Screen>
      <Card style={styles.me}>
        <Avatar name={name} tone="info" size="lg" decorative />
        <View style={{ flexShrink: 1 }}>
          <AppText variant="title">{name}</AppText>
          <AppText variant="muted" numberOfLines={1}>
            {user?.email ?? ''}
          </AppText>
        </View>
      </Card>
      {pending > 0 && (
        <Card style={{ padding: space.lg }}>
          <Pressable accessibilityRole="link" onPress={() => router.push('/pending')} style={styles.between}>
            <AppText style={{ fontWeight: '700' }}>{t('menu.pending', { count: pending })}</AppText>
            <ChevronRight size={18} color={colors.fgMuted} style={{ transform: [{ scaleX: I18nManager.isRTL ? -1 : 1 }] }} />
          </Pressable>
        </Card>
      )}
      <CompanySwitcher />
      <View style={styles.grid}>
        {/* The demo's notifications: left out once the real feed is open (docs/26). */}
        {SECTIONS.filter(({ href }) => !(ACTIVITY_FEED_READY && href === '/notifications')).map(({ label, Icon, needs, ...section }) => {
          const href = offered(needs) ? section.href : undefined;
          return (
          <Pressable
            key={label}
            accessibilityRole={href ? 'link' : undefined}
            accessibilityLabel={href ? t(label) : t('menu.soonLabel', { label: t(label) })}
            disabled={!href}
            onPress={() => href && router.push(href)}
            style={[styles.tile, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}
          >
            <Icon size={24} color={colors.primary} />
            <AppText style={{ fontWeight: '700' }}>{t(label)}</AppText>
            {!href && <Badge>{t('menu.soon')}</Badge>}
          </Pressable>
          );
        })}
      </View>
      <Card style={{ padding: space.lg, gap: space.sm }}>
        <AppText variant="title">{t('menu.settings')}</AppText>
        <View style={styles.between}>
          <AppText variant="muted">{t('menu.theme')}</AppText>
          <AppText>{scheme === 'dark' ? t('menu.themeDark') : t('menu.themeLight')}</AppText>
        </View>
        <Pressable accessibilityRole="link" onPress={() => router.push('/settings')} style={styles.between}>
          <AppText variant="muted">{t('menu.settingsMe')}</AppText>
          {/* Points forward in the reading direction: flipped right to left. */}
          <ChevronRight size={18} color={colors.fgMuted} style={{ transform: [{ scaleX: I18nManager.isRTL ? -1 : 1 }] }} />
        </Pressable>
      </Card>
      {/* Everything of the session leaves this phone, even offline — what is not sent yet too, once the person has said so. */}
      {confirming && unsent > 0 ? (
        <UnsentConfirm
          count={unsent}
          reason="signOut"
          onCancel={() => setConfirming(false)}
          onConfirm={() => void signOut()}
        />
      ) : (
        <Button variant="secondary" disabled={switching} onPress={() => (unsent > 0 ? setConfirming(true) : void signOut())}>
          {t('menu.signOut')}
        </Button>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  me: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: { width: '48.5%', minHeight: 104, padding: space.md, borderRadius: radius.surface, borderWidth: StyleSheet.hairlineWidth, gap: space.sm, justifyContent: 'space-between' },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
