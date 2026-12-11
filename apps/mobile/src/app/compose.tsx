import { router } from 'expo-router';
import { Camera, NotebookPen, Receipt, ShieldCheck, TriangleAlert, Truck, UserCheck } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HSE_READY } from '@/features/hse/hse-ready';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { useColors } from '@/shared/theme/use-colors';
import { space, toneColors, type Tone } from '@/shared/theme/tokens';
import { AppText, Badge } from '@/shared/ui/kit';
import { ACTIVITY_FEED_READY } from '@/features/activity/ready';

/**
 * The « + » sheet: every way to add something to a worksite.
 *
 * The roll call, a photo, an expense and a delivery have a screen; a problem
 * is listed, marked « Bientôt » and disabled — the same promise as the web's
 * sheet, kept honest the same way.
 */
const ACTIONS: { key: string; tone: Tone; Icon: typeof Camera; href: '/team' | '/publish' | '/expense' | '/delivery' | '/journal' | '/hse' | '/safety-talk'; ready?: () => boolean }[] = [
  { key: 'attendance', tone: 'info', Icon: UserCheck, href: '/team' },
  { key: 'photo', tone: 'success', Icon: Camera, href: '/publish' },
  { key: 'expense', tone: 'signal', Icon: Receipt, href: '/expense' },
  { key: 'delivery', tone: 'signal', Icon: Truck, href: '/delivery' },
  { key: 'journal', tone: 'info', Icon: NotebookPen, href: '/journal' },
  // A safety report once the API serves it (docs/36 §4); « Bientôt » until then.
  { key: 'problem', tone: 'danger', Icon: TriangleAlert, href: '/hse', ready: () => HSE_READY },
  // The day's safety talk (docs/36 §3), on the same flag.
  { key: 'talk', tone: 'success', Icon: ShieldCheck, href: '/safety-talk', ready: () => HSE_READY },
];

export default function AddSheet() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { t } = useI18n();
  return (
    <View style={[styles.sheet, { backgroundColor: colors.surfaceRaised, paddingBottom: space.xl + insets.bottom }]}>
      <AppText variant="heading" style={{ marginBottom: space.sm }}>
        {t('compose.title')}
      </AppText>
      {/* « Photo » publishes to the demo feed: left out once the real feed is open (docs/26). */}
      {ACTIONS.filter(({ key }) => !(ACTIVITY_FEED_READY && key === 'photo')).map(({ key, tone, Icon, ready, ...action }) => {
        // Read at each showing, not when the module loads.
        const href = !ready || ready() ? action.href : undefined;
        const { bg, fg } = toneColors(colors, tone);
        return (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityState={{ disabled: !href }}
            disabled={!href}
            onPress={() => {
              if (href) {
                router.back();
                router.push(href);
              }
            }}
            style={styles.row}
          >
            <View style={[styles.disc, { backgroundColor: bg, opacity: href ? 1 : 0.6 }]}>
              <Icon size={20} color={fg} />
            </View>
            <View style={{ flex: 1, opacity: href ? 1 : 0.6 }}>
              <AppText style={{ fontWeight: '700' }}>{t(`compose.${key}.label`)}</AppText>
              <AppText variant="muted">{t(`compose.${key}.hint`)}</AppText>
            </View>
            {!href && <Badge>{t('menu.soon')}</Badge>}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, padding: space.xl, gap: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, minHeight: 56 },
  disc: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
