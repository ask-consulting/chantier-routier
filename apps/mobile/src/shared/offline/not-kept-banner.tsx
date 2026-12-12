import { View } from 'react-native';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { useColors } from '@/shared/theme/use-colors';
import { space, text } from '@/shared/theme/tokens';
import { AppText } from '@/shared/ui/kit';
import { useShownOnTop } from '@/shared/ui/top-banners';
import { useAnyNotKept } from './not-kept';

/** Entries the phone could not keep, said above every screen: nothing to dismiss — it goes once they are kept, or sent. */
export function NotKeptBanner() {
  const { t } = useI18n();
  const colors = useColors();
  const shown = useAnyNotKept();
  useShownOnTop(shown);
  if (!shown) {
    return null;
  }
  return (
    <View accessibilityRole="alert" style={{ backgroundColor: colors.signalSubtle, borderColor: colors.signal, borderWidth: 1, padding: space.sm }}>
      <AppText style={{ color: colors.signalOnSubtle, fontSize: text.sm, fontWeight: '600' }}>{t('notKept.banner')}</AppText>
    </View>
  );
}
