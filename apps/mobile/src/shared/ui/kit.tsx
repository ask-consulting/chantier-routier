import type { ReactNode } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text, toneColors, type Tone } from '@/shared/theme/tokens';
import { initialsOf } from '@/shared/lib/format';

/**
 * The few pieces every screen is built from — the mobile twin of the web's
 * `shared/ui`. They know no domain: a card does not know it holds a worksite.
 */

type Variant = 'body' | 'muted' | 'small' | 'title' | 'heading' | 'display';

const VARIANT: Record<Variant, TextStyle> = {
  body: { fontSize: text.md },
  muted: { fontSize: text.sm },
  small: { fontSize: text.xs },
  title: { fontSize: text.lg, fontWeight: '600' },
  heading: { fontSize: text.xxl, fontWeight: '700', letterSpacing: -0.3 },
  display: { fontSize: text.display, fontWeight: '700', letterSpacing: -0.5 },
};

export function AppText({
  variant = 'body',
  style,
  children,
  numberOfLines,
}: {
  variant?: Variant;
  style?: StyleProp<TextStyle>;
  children: ReactNode;
  numberOfLines?: number;
}) {
  const colors = useColors();
  const muted = variant === 'muted' || variant === 'small';
  return (
    <Text
      numberOfLines={numberOfLines}
      style={[{ color: muted ? colors.fgMuted : colors.fg }, VARIANT[variant], style]}
    >
      {children}
    </Text>
  );
}

/**
 * A screen's scrolling body, on the page background.
 *
 * `edges` names the sides the screen touches without a bar of the app's own in
 * between: a screen with no header (`top`) or no tab bar (`bottom`) has to keep
 * clear of the status bar and of Android's buttons itself — on Android 15 the
 * app is drawn edge to edge, under both.
 */
export function Screen({
  children,
  style,
  edges = [],
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  edges?: readonly ('top' | 'bottom')[];
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ backgroundColor: colors.surface }}
      contentContainerStyle={[
        {
          padding: space.md,
          gap: space.md,
          paddingTop: space.md + (edges.includes('top') ? insets.top : 0),
          paddingBottom: space.xxl + (edges.includes('bottom') ? insets.bottom : 0),
        },
        style,
      ]}
    >
      {children}
    </ScrollView>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const colors = useColors();
  return (
    <View
      style={[
        {
          backgroundColor: colors.surfaceRaised,
          borderColor: colors.border,
          borderWidth: StyleSheet.hairlineWidth,
          borderRadius: radius.surface,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const AVATAR = { sm: 32, md: 40, lg: 48, xl: 84 } as const;

/** Initials in a disc. Hidden from screen readers when the name is written beside it. */
export function Avatar({
  name,
  label,
  tone = 'info',
  size = 'md',
  decorative = false,
  style,
}: {
  name: string;
  label?: string;
  tone?: Tone;
  size?: keyof typeof AVATAR;
  decorative?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  const { bg, fg } = toneColors(colors, tone);
  const side = AVATAR[size];
  return (
    <View
      accessible={!decorative}
      accessibilityRole={decorative ? undefined : 'image'}
      accessibilityLabel={decorative ? undefined : name}
      importantForAccessibility={decorative ? 'no-hide-descendants' : 'auto'}
      style={[
        {
          width: side,
          height: side,
          borderRadius: side / 2,
          backgroundColor: bg,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}
    >
      {/* Letters drawn to fit the circle, as a picture: never grown past it — the name is written beside, and grows. */}
      <Text allowFontScaling={false} style={{ color: fg, fontWeight: '700', fontSize: side * 0.36 }}>
        {label ?? initialsOf(name)}
      </Text>
    </View>
  );
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  const colors = useColors();
  const { bg, fg } = toneColors(colors, tone);
  return (
    <View style={{ backgroundColor: bg, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start' }}>
      <Text style={{ color: fg, fontSize: text.xs, fontWeight: '600' }}>{children}</Text>
    </View>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost';

/** A button with a 44pt target at least — a thumb in a work glove has to hit it. */
export function Button({
  variant = 'secondary',
  children,
  icon,
  style,
  ...props
}: PressableProps & { variant?: ButtonVariant; children: ReactNode; icon?: ReactNode; style?: StyleProp<ViewStyle> }) {
  const colors = useColors();
  const bg = variant === 'primary' ? colors.primary : variant === 'secondary' ? colors.surfaceMuted : 'transparent';
  const fg = variant === 'primary' ? colors.fgOnAccent : colors.fg;
  return (
    <Pressable
      accessibilityRole="button"
      // Its words as its name, unless one is given: what a reader says is what is shown.
      accessibilityLabel={typeof children === 'string' ? children : undefined}
      {...props}
      style={({ pressed }) => [
        {
          minHeight: 44,
          paddingHorizontal: space.lg,
          borderRadius: radius.control,
          backgroundColor: bg,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: space.sm,
          opacity: props.disabled ? 0.5 : pressed ? 0.8 : 1,
        },
        style,
      ]}
    >
      {icon}
      <Text style={{ color: fg, fontWeight: '600', fontSize: text.md }}>{children}</Text>
    </Pressable>
  );
}

/** A round chip that is on or off — filters, choices. */
export function Chip({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      onPress={onPress}
      // 36 drawn, 44 pressed: the target a thumb needs. It grows with a larger text.
      hitSlop={{ top: 4, bottom: 4 }}
      style={{
        minHeight: 36,
        paddingVertical: space.xs,
        paddingHorizontal: space.lg,
        borderRadius: radius.pill,
        justifyContent: 'center',
        backgroundColor: on ? colors.primary : colors.surfaceRaised,
        borderWidth: on ? 0 : StyleSheet.hairlineWidth,
        borderColor: colors.borderStrong,
      }}
    >
      <Text style={{ color: on ? colors.fgOnAccent : colors.fgMuted, fontWeight: '600', fontSize: text.sm }}>{label}</Text>
    </Pressable>
  );
}

/** The band across the top of a card or a profile — where the photo will go. */
export function Cover({ tone = 'info', height, children }: { tone?: Tone; height: number; children?: ReactNode }) {
  const colors = useColors();
  return <View style={{ height, backgroundColor: toneColors(colors, tone).bg }}>{children}</View>;
}

/** A thin bar, filled to `value` percent. */
export function ProgressBar({ value, color, track }: { value: number; color: string; track?: string }) {
  const colors = useColors();
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: value }}
      style={{ height: 8, borderRadius: 4, backgroundColor: track ?? colors.surfaceMuted, overflow: 'hidden' }}
    >
      <View style={{ width: `${Math.max(0, Math.min(100, value))}%`, height: '100%', borderRadius: 4, backgroundColor: color }} />
    </View>
  );
}

/** A short notice at the top of the app — something the person must do, said once. */
export function Notice({ children }: { children: ReactNode }) {
  const colors = useColors();
  return (
    <View
      accessibilityRole="alert"
      testID="notice"
      style={{ backgroundColor: colors.signalSubtle, borderColor: colors.signal, borderWidth: 1, padding: space.sm }}
    >
      <Text style={{ color: colors.signalOnSubtle, fontSize: text.sm, fontWeight: '600' }}>{children}</Text>
    </View>
  );
}

/** The words of the preview banner: the same on every screen, so that nobody reads past it. */
export const PREVIEW_TITLE = 'Aperçu — données fictives';

/**
 * At the top of every business screen not yet wired to the API: a real
 * account must never take a made-up figure for its own. Removed screen by
 * screen as each is wired. `children` says what this screen does not do yet.
 */
export function PreviewBanner({ children }: { children?: ReactNode }) {
  const colors = useColors();
  return (
    <View
      accessibilityRole="alert"
      accessibilityLabel={PREVIEW_TITLE}
      testID="preview-banner"
      style={{
        backgroundColor: colors.signalSubtle,
        borderColor: colors.signal,
        borderWidth: 1,
        borderRadius: radius.control,
        padding: space.sm,
        gap: 2,
      }}
    >
      <Text style={{ color: colors.signalOnSubtle, fontSize: text.sm, fontWeight: '700' }}>{PREVIEW_TITLE}</Text>
      {children ? <Text style={{ color: colors.signalOnSubtle, fontSize: text.xs }}>{children}</Text> : null}
    </View>
  );
}
