import { View } from 'react-native';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button } from '@/shared/ui/kit';
import { useExpenseQueue } from '../offline/queue-provider';

/** Expenses given up past seven days: said above every screen until read, as the receptions' are. */
export function DroppedExpensesBanner() {
  const colors = useColors();
  const { t } = useI18n();
  const { dropped, acknowledgeDropped } = useExpenseQueue();
  if (dropped === 0) {
    return null;
  }
  return (
    <View accessibilityRole="alert" style={{ backgroundColor: colors.signalSubtle, borderColor: colors.signal, borderWidth: 1, padding: space.sm, gap: space.sm }}>
      <AppText style={{ color: colors.signalOnSubtle, fontSize: text.sm, fontWeight: '600' }}>{t('expense.dropped', { count: dropped })}</AppText>
      <Button onPress={acknowledgeDropped}>{t('expense.understood')}</Button>
    </View>
  );
}
