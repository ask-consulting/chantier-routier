import { BrickWall, ChartNoAxesCombined, ChevronRight, Handshake, Truck, Wallet } from 'lucide-react-native';
import { router } from 'expo-router';
import { useState } from 'react';
import { I18nManager, Pressable, StyleSheet, useColorScheme, View } from 'react-native';
import { Permission } from '@chantia/shared';
import { useSession } from '@/features/session/session-provider';
import { useAccessKnown, useAllows } from '@/features/session/use-permission';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { CompanySwitcher } from '@/features/session/ui/company-switcher';
import { usePendingWrites } from '@/shared/offline/outbox';
import { usePendingRows } from '@/shared/offline/pending-rows';
import { UnsentConfirm } from '@/shared/offline/unsent-confirm';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space } from '@/shared/theme/tokens';
import { AppText, Avatar, Button, Card, Screen } from '@/shared/ui/kit';

/**
 * The « Menu » tab: who you are, every other section as a tile, the settings.
 *
 * A tile is there for whoever holds its right, and only for them, as the web's
 * menu. Inviting people is done on the web (tech lead, 2026-12-12).
 */
const SECTIONS: { label: string; Icon: typeof Truck; href: '/site-equipment' | '/site-materials' | '/site-costs' | '/direction' | '/clients'; needs: Permission }[] = [
  // The company's clients and whom to call there, read only, online only — client:read.
  { label: 'menu.clients', Icon: Handshake, href: '/clients', needs: Permission.CLIENT_READ },
  // The machines on a worksite, read only — with the fleet's right (docs/02 §3.9).
  { label: 'menu.equipment', Icon: Truck, href: '/site-equipment', needs: Permission.EQUIPMENT_READ },
  // What the worksite's tasks plan of each material, read only, never a price — material:read, as the web's section.
  { label: 'menu.materials', Icon: BrickWall, href: '/site-materials', needs: Permission.MATERIAL_READ },
  // What a worksite costs against its budget, online only — budget:read on the worksite chosen.
  { label: 'menu.costs', Icon: Wallet, href: '/site-costs', needs: Permission.BUDGET_READ },
  // Every worksite in progress whose budget one reads, online only — the same right, wherever it is held.
  { label: 'menu.direction', Icon: ChartNoAxesCombined, href: '/direction', needs: Permission.BUDGET_READ },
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
  const allows = useAllows();
  const access = useAccessKnown();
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
      {/* No tile and no word would read as « nothing for you »: unreadable rights are said. */}
      {access.state === 'failed' && (
        <Card style={{ padding: space.lg, gap: space.sm }}>
          <AppText variant="muted">{t('menu.rightsUnread')}</AppText>
          <Button onPress={access.retry}>{t('notKnown.again')}</Button>
        </Card>
      )}
      <View style={styles.grid}>
        {SECTIONS.filter(({ needs }) => allows(needs)).map(({ label, Icon, href }) => (
          <Pressable
            key={label}
            accessibilityRole="link"
            accessibilityLabel={t(label)}
            onPress={() => router.push(href)}
            style={[styles.tile, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}
          >
            <Icon size={24} color={colors.primary} />
            <AppText style={{ fontWeight: '700' }}>{t(label)}</AppText>
          </Pressable>
        ))}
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
