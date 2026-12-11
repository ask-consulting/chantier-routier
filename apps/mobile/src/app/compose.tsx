import { router } from 'expo-router';
import { Camera, NotebookPen, Receipt, TriangleAlert, Truck, UserCheck } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
const ACTIONS: { key: string; label: string; hint: string; tone: Tone; Icon: typeof Camera; href?: '/team' | '/publish' | '/expense' | '/delivery' | '/journal' }[] = [
  { key: 'attendance', label: "Pointer l'équipe", hint: 'Qui est là ce matin', tone: 'info', Icon: UserCheck, href: '/team' },
  { key: 'photo', label: 'Photo du chantier', hint: 'Montrer où en sont les travaux', tone: 'success', Icon: Camera, href: '/publish' },
  { key: 'expense', label: 'Dépense', hint: 'Un achat, une facture', tone: 'signal', Icon: Receipt, href: '/expense' },
  { key: 'delivery', label: 'Livraison de matières', hint: 'Ce qui est arrivé sur le chantier', tone: 'signal', Icon: Truck, href: '/delivery' },
  { key: 'journal', label: 'Journal de chantier', hint: 'Travaux faits, incident, visite', tone: 'info', Icon: NotebookPen, href: '/journal' },
  { key: 'problem', label: 'Signaler un problème', hint: 'Panne, retard, accident', tone: 'danger', Icon: TriangleAlert },
];

export default function AddSheet() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.sheet, { backgroundColor: colors.surfaceRaised, paddingBottom: space.xl + insets.bottom }]}>
      <AppText variant="heading" style={{ marginBottom: space.sm }}>
        Ajouter
      </AppText>
      {/* « Photo » publishes to the demo feed: left out once the real feed is open (docs/26). */}
      {ACTIONS.filter(({ key }) => !(ACTIVITY_FEED_READY && key === 'photo')).map(({ key, label, hint, tone, Icon, href }) => {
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
              <AppText style={{ fontWeight: '700' }}>{label}</AppText>
              <AppText variant="muted">{hint}</AppText>
            </View>
            {!href && <Badge>Bientôt</Badge>}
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
