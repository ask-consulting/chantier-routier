import { useWindowDimensions } from 'react-native';

/**
 * The width a text needs beside something else, grown with the phone's text
 * size: as a `flexBasis` in a row that wraps, what does not fit goes to the next
 * line — never a word cut in the middle of its letters.
 */
export function useTextRoom(): (points: number) => { flexGrow: 1; flexShrink: 1; flexBasis: number } {
  const { fontScale } = useWindowDimensions();
  return (points) => ({ flexGrow: 1, flexShrink: 1, flexBasis: points * fontScale });
}

/** The tab bar, grown by what a larger text adds to the one line of its labels, and by the system's bar under it. */
export const tabBarHeight = (fontScale: number, bottom: number): number => 64 + 14 * Math.max(0, fontScale - 1) + bottom;

/** How many tiles stand side by side: three, or fewer when a larger text needs the width. `around`: what the screen takes on both sides. */
export function tilesAcross(width: number, fontScale: number, around: number): 1 | 2 | 3 {
  const TILE = 82;
  const GAP = 8;
  const fit = Math.floor((width - around + GAP) / (TILE * fontScale + GAP));
  return fit >= 3 ? 3 : fit === 2 ? 2 : 1;
}
