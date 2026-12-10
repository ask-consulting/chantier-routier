import { StyleSheet } from 'react-native';
import { screen } from '@testing-library/react-native';

/**
 * What breaks when the phone's text is made larger (Settings → font size,
 * `fontScale` 1.3 and 2), read on the rendered tree. Jest lays nothing out: so
 * it checks the rules that let text grow without being cut or overlapping —
 *
 * - no text forbidden to grow (`allowFontScaling={false}`, a `maxFontSizeMultiplier` under 2);
 * - no fixed `height` around a text: it would cut it — `minHeight` grows with it;
 * - a target a finger presses is 44 pt at least, `hitSlop` included, when its size is set.
 *
 * A picture is left out — an avatar's letters are drawn to fit it, the name
 * beside them grows (`accessibilityRole="image"`, or hidden as decorative).
 *
 * Every problem says where: the texts it holds.
 */
type Host = { type: unknown; props: Record<string, unknown>; children: (Host | string)[] };

const MIN_TARGET = 44;

const textOf = (node: Host): string =>
  node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('').slice(0, 60);

const holdsText = (node: Host): boolean => node.children.some((child) => typeof child === 'string' || (child.type === 'Text' ? true : holdsText(child)));

const flat = (style: unknown): Record<string, unknown> => (StyleSheet.flatten(style as never) ?? {}) as Record<string, unknown>;

const slop = (value: unknown): number => {
  if (typeof value === 'number') {
    return 2 * value;
  }
  const insets = (value ?? {}) as { top?: number; bottom?: number };
  return (insets.top ?? 0) + (insets.bottom ?? 0);
};

export function largeTextProblems(): string[] {
  const found: string[] = [];
  const visit = (node: Host | string) => {
    if (typeof node === 'string') {
      return;
    }
    if (node.props.accessibilityRole === 'image' || node.props.importantForAccessibility === 'no-hide-descendants') {
      return;
    }
    const style = flat(node.props.style);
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
    const pressed = typeof node.props.onClick === 'function' || node.props.accessibilityRole === 'button' || node.props.accessibilityRole === 'link';
    if (pressed && node.type !== 'Text') {
      const set = [style.height, style.minHeight].filter((value): value is number => typeof value === 'number');
      if (set.length > 0 && Math.max(...set) + slop(node.props.hitSlop) < MIN_TARGET) {
        found.push(`a target of ${Math.max(...set) + slop(node.props.hitSlop)} pt: « ${textOf(node) || String(node.props.accessibilityLabel ?? '')} »`);
      }
    }
    node.children.forEach(visit);
  };
  visit(screen.root as unknown as Host);
  return found;
}
