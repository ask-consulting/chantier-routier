import { StyleSheet } from 'react-native';
import { screen } from '@testing-library/react-native';

/**
 * What breaks when the phone's text is made larger (Settings → font size,
 * `fontScale` 1.3 and 2), read on the rendered tree. Jest lays nothing out: so
 * it checks the rules that let text grow without being cut or overlapping —
 *
 * - no text forbidden to grow (`allowFontScaling={false}`, a `maxFontSizeMultiplier` under 2);
 * - no fixed `height` around a text: it would cut it — `minHeight` grows with it;
 * - two buttons with words on one row that does not wrap: the last one leaves the screen, or its words are cut;
 * - a target a finger presses is 44 pt at least, high and wide, `hitSlop` included, when its size is set.
 *
 * A picture's text is left out — an avatar's letters are drawn to fit it, the
 * name beside them grows (`accessibilityRole="image"`, or hidden as
 * decorative) — but never the target: a pressable picture is 44 pt too.
 *
 * Every problem says where: the texts it holds.
 */
type Host = { type: unknown; props: Record<string, unknown>; children: (Host | string)[] };

const MIN_TARGET = 44;

const textOf = (node: Host): string =>
  node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('').slice(0, 60);

const holdsText = (node: Host): boolean => node.children.some((child) => typeof child === 'string' || (child.type === 'Text' ? true : holdsText(child)));

const isPressed = ({ props }: Host): boolean => typeof props.onClick === 'function' || props.accessibilityRole === 'button' || props.accessibilityRole === 'link';

const flat = (style: unknown): Record<string, unknown> => (StyleSheet.flatten(style as never) ?? {}) as Record<string, unknown>;

/** What `hitSlop` adds across one axis: top and bottom, or left and right — React Native's `hitSlop` has no start or end. */
const slop = (value: unknown, axis: 'height' | 'width'): number => {
  if (typeof value === 'number') {
    return 2 * value;
  }
  const insets = (value ?? {}) as { top?: number; bottom?: number; left?: number; right?: number };
  return axis === 'height' ? (insets.top ?? 0) + (insets.bottom ?? 0) : (insets.left ?? 0) + (insets.right ?? 0);
};

/** The size set on one axis, its `hitSlop` added; `null` when nothing sets it — the content decides. */
const reach = (style: Record<string, unknown>, axis: 'height' | 'width', hitSlop: unknown): number | null => {
  const least = axis === 'height' ? 'minHeight' : 'minWidth';
  const set = [style[axis], style[least]].filter((value): value is number => typeof value === 'number');
  return set.length === 0 ? null : Math.max(...set) + slop(hitSlop, axis);
};

export function largeTextProblems(): string[] {
  const found: string[] = [];
  const visit = (node: Host | string) => {
    if (typeof node === 'string') {
      return;
    }
    const style = flat(node.props.style);
    const pressed = isPressed(node);
    const worded = node.children.filter((child): child is Host => typeof child !== 'string' && isPressed(child) && holdsText(child));
    if (style.flexDirection === 'row' && style.flexWrap !== 'wrap' && worded.length > 1) {
      found.push(`buttons on a row that does not wrap: « ${worded.map(textOf).join(' » « ')} »`);
    }
    if (pressed && node.type !== 'Text') {
      for (const axis of ['height', 'width'] as const) {
        const size = reach(style, axis, node.props.hitSlop);
        if (size !== null && size < MIN_TARGET) {
          found.push(`a target ${size} pt ${axis === 'height' ? 'high' : 'wide'}: « ${textOf(node) || String(node.props.accessibilityLabel ?? '')} »`);
        }
      }
    }
    // Checked as a target above, a picture's own letters are not text that must grow.
    if (node.props.accessibilityRole === 'image' || node.props.importantForAccessibility === 'no-hide-descendants') {
      return;
    }
    if (node.type === 'Text') {
      if (node.props.allowFontScaling === false) {
        found.push(`a text forbidden to grow: « ${textOf(node)} »`);
      }
      const most = node.props.maxFontSizeMultiplier;
      if (typeof most === 'number' && most > 0 && most < 2) {
        found.push(`a text held under twice its size (${most}): « ${textOf(node)} »`);
      }
    } else if (typeof style.height === 'number' && holdsText(node)) {
      found.push(`a fixed height of ${style.height} around « ${textOf(node)} »: it would cut it`);
    }
    node.children.forEach(visit);
  };
  visit(screen.root as unknown as Host);
  return found;
}
