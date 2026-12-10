import { View } from 'react-native';
import { useColors } from '@/shared/theme/use-colors';
import { space, text } from '@/shared/theme/tokens';
import { AppText, Button } from '@/shared/ui/kit';
import { useShownOnTop } from '@/shared/ui/top-banners';

/**
 * Writes a queue gave up on past seven days: lost work, said above every
 * screen — not only the one it was made on, which the person may never open
 * again — until they have read it.
 */
export function GivenUpBanner({ message, understood, onAcknowledge }: { message: string; understood: string; onAcknowledge: () => void }) {
  const colors = useColors();
  useShownOnTop(true);
  return (
    <View
      accessibilityRole="alert"
      style={{ backgroundColor: colors.signalSubtle, borderColor: colors.signal, borderWidth: 1, padding: space.sm, gap: space.sm }}
    >
      <AppText style={{ color: colors.signalOnSubtle, fontSize: text.sm, fontWeight: '600' }}>{message}</AppText>
      <Button onPress={onAcknowledge}>{understood}</Button>
    </View>
  );
}
