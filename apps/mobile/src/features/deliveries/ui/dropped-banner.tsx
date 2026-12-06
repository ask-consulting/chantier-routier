import { View } from 'react-native';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { useColors } from '@/shared/theme/use-colors';
import { space, text } from '@/shared/theme/tokens';
import { AppText, Button } from '@/shared/ui/kit';
import { useDeliveryQueue } from '../offline/queue-provider';

/**
 * Receptions given up past seven days: a lost proof of delivery. Said above
 * every screen — not only the reception's, which the person may never open
 * again — until they have read it.
 */
export function DroppedReceptionsBanner() {
  const colors = useColors();
  const { t } = useI18n();
  const { dropped, acknowledgeDropped } = useDeliveryQueue();
  if (dropped === 0) {
    return null;
  }
  return (
    <View
      accessibilityRole="alert"
      style={{ backgroundColor: colors.signalSubtle, borderColor: colors.signal, borderWidth: 1, padding: space.sm, gap: space.sm }}
    >
      <AppText style={{ color: colors.signalOnSubtle, fontSize: text.sm, fontWeight: '600' }}>{t('deliveries.dropped', { count: dropped })}</AppText>
      <Button onPress={acknowledgeDropped}>{t('deliveries.understood')}</Button>
    </View>
  );
}
