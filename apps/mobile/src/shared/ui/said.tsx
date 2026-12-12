import { useEffect } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { AppText } from './kit';

/** What became of the last gesture, shown beside what was pressed, and read aloud: a screen reader is not looking there. */
export function Said({ children }: { children: string }) {
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(children);
  }, [children]);
  return (
    <View>
      <AppText>{children}</AppText>
    </View>
  );
}
