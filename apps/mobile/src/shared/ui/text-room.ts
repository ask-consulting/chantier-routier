import { useWindowDimensions } from 'react-native';
import { space } from '@/shared/theme/tokens';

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

/**
 * How wide a tile is so that three stand side by side, or fewer when a larger
 * text needs the width — the spaces between them counted, in whole points, so
 * that the last one never falls to the next line. `around`: what the screen and
 * the card take on both sides, borders included.
 */
export function tileWidth(width: number, fontScale: number, around: number): number {
  const TILE = 82;
  const room = width - around;
  const across = Math.min(3, Math.max(1, Math.floor((room + TILE_GAP) / (TILE * fontScale + TILE_GAP))));
  return Math.floor((room - TILE_GAP * (across - 1)) / across);
}

/** The space between two tiles. */
export const TILE_GAP = space.sm;
