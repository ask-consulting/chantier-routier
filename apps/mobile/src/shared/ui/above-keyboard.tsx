import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Keyboard, Platform, View, type StyleProp, type ViewStyle } from 'react-native';

/**
 * For a scroll that holds a form: a button pressed while the keyboard is open
 * answers at the first press — elsewhere, a press still closes the keyboard —
 * and the iPhone leaves room for the keyboard by itself.
 */
export const FORM_SCROLL = { keyboardShouldPersistTaps: 'handled', automaticallyAdjustKeyboardInsets: true } as const;

/**
 * Android draws the app edge to edge: the keyboard comes over it, and the
 * window no longer shrinks. What is inside stops where the keyboard starts, so
 * the scroll view shows the field typed in, and its last button can be reached.
 */
export function AboveKeyboard({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const box = useRef<ComponentRef<typeof View>>(null);
  /** Where the keyboard starts on the screen; `null` while it is closed. */
  const keyboard = useRef<number | null>(null);
  const [covered, setCovered] = useState(0);

  // Its own place never depends on the room left inside: measured again, it says the same.
  const measure = useCallback(() => {
    if (keyboard.current === null) {
      setCovered(0);
      return;
    }
    box.current?.measureInWindow((_x, y, _width, height) => {
      setCovered(keyboard.current === null ? 0 : Math.max(0, y + height - keyboard.current));
    });
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') {
      return;
    }
    const opened = Keyboard.addListener('keyboardDidShow', (event) => {
      keyboard.current = event.endCoordinates.screenY;
      measure();
    });
    const closed = Keyboard.addListener('keyboardDidHide', () => {
      keyboard.current = null;
      measure();
    });
    return () => {
      opened.remove();
      closed.remove();
    };
  }, [measure]);

  return (
    <View ref={box} testID="above-keyboard" onLayout={measure} style={[{ flex: 1, paddingBottom: covered }, style]}>
      {children}
    </View>
  );
}
