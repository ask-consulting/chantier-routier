import { View } from 'react-native';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space } from '@/shared/theme/tokens';
import { AppText, Button } from '@/shared/ui/kit';

/**
 * Before what would lose the writes not yet sent — signing out, moving to
 * another company: how many, and the choice to go on or not.
 */
export function UnsentConfirm({
  count,
  reason,
  organizationName,
  onConfirm,
  onCancel,
}: {
  /** Taps of the roll call and receptions together. */
  count: number;
  reason: 'signOut' | 'switch';
  /** The company moved to, for « switch ». */
  organizationName?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const colors = useColors();
  const { t } = useI18n();
  return (
    <View accessibilityRole="alert" style={{ gap: space.sm, padding: space.md, borderRadius: radius.control, backgroundColor: colors.dangerSubtle }}>
      <AppText style={{ color: colors.dangerOnSubtle }}>{t(`unsent.${reason}`, { count })}</AppText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        <Button style={{ flexGrow: 1 }} onPress={onCancel}>
          {t('unsent.wait')}
        </Button>
        <Button variant="primary" style={{ flexGrow: 1 }} onPress={onConfirm}>
          {reason === 'signOut' ? t('unsent.signOutAnyway') : t('unsent.switchAnyway', { name: organizationName ?? '' })}
        </Button>
      </View>
    </View>
  );
}
