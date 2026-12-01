/**
 * Chantia's design tokens, for React Native.
 *
 * The same two layers as the web (`apps/web/src/app/globals.css`): a raw
 * palette, then what each colour is *for*. Screens only ever use the second.
 * The values are copied, not imported — CSS variables do not exist here — so a
 * colour changed on one side must be changed on the other; `docs/11` lists them.
 *
 * Why not NativeWind, as `docs/03` first planned: at the time of writing its
 * stable line (4.2.7) is documented up to Expo SDK 57, and the app starts on
 * SDK 58. A styling layer that only works through a Babel and Metro plugin is
 * the wrong thing to bet on unverified; `StyleSheet` with these tokens is plain
 * React Native and cannot break on an SDK upgrade.
 */

const palette = {
  blue50: '#eff6ff',
  blue100: '#dbeafe',
  blue200: '#bfdbfe',
  blue400: '#60a5fa',
  blue500: '#3b82f6',
  blue600: '#1d4ed8',
  blue700: '#1e40af',
  blue950: '#10193a',
  yellow50: '#fffbeb',
  yellow100: '#fef3c7',
  yellow400: '#fbbf24',
  yellow500: '#f5a623',
  yellow700: '#b45309',
  yellow950: '#2c1a04',
  green50: '#f0fdf4',
  green100: '#dcfce7',
  green400: '#4ade80',
  green600: '#15803d',
  green700: '#166534',
  green950: '#0a2417',
  red50: '#fef2f2',
  red100: '#fee2e2',
  red400: '#f87171',
  red600: '#b91c1c',
  red700: '#991b1b',
  red950: '#300f0f',
  slate50: '#f8fafc',
  slate100: '#f1f5f9',
  slate200: '#e2e8f0',
  slate300: '#cbd5e1',
  slate400: '#94a3b8',
  slate500: '#64748b',
  slate600: '#475569',
  slate700: '#334155',
  slate800: '#1e293b',
  slate900: '#0f172a',
  slate950: '#020617',
  white: '#ffffff',
} as const;

export interface Colors {
  surface: string;
  surfaceRaised: string;
  surfaceMuted: string;
  fg: string;
  fgMuted: string;
  fgSubtle: string;
  fgOnAccent: string;
  border: string;
  borderStrong: string;
  primary: string;
  primarySubtle: string;
  primaryOnSubtle: string;
  signal: string;
  signalSubtle: string;
  signalOnSubtle: string;
  success: string;
  successSubtle: string;
  successOnSubtle: string;
  danger: string;
  dangerSubtle: string;
  dangerOnSubtle: string;
  neutralSubtle: string;
  neutralOnSubtle: string;
  scrim: string;
}

export const light: Colors = {
  surface: palette.slate100,
  surfaceRaised: palette.white,
  surfaceMuted: palette.slate100,
  fg: palette.slate900,
  fgMuted: palette.slate500,
  fgSubtle: palette.slate400,
  fgOnAccent: palette.white,
  border: palette.slate200,
  borderStrong: palette.slate300,
  primary: palette.blue600,
  primarySubtle: palette.blue50,
  primaryOnSubtle: palette.blue700,
  signal: palette.yellow500,
  signalSubtle: palette.yellow50,
  signalOnSubtle: palette.yellow700,
  success: palette.green600,
  successSubtle: palette.green50,
  successOnSubtle: palette.green700,
  danger: palette.red600,
  dangerSubtle: palette.red50,
  dangerOnSubtle: palette.red700,
  neutralSubtle: palette.slate100,
  neutralOnSubtle: palette.slate700,
  scrim: 'rgba(15, 23, 42, 0.45)',
};

export const dark: Colors = {
  surface: '#0b1220',
  surfaceRaised: palette.slate900,
  surfaceMuted: palette.slate800,
  fg: palette.slate200,
  fgMuted: palette.slate400,
  fgSubtle: palette.slate500,
  fgOnAccent: palette.white,
  border: palette.slate800,
  borderStrong: palette.slate700,
  // Filled buttons keep the deep blue: white on #3b82f6 fails contrast for body text.
  primary: palette.blue600,
  primarySubtle: palette.blue950,
  primaryOnSubtle: palette.blue200,
  signal: palette.yellow400,
  signalSubtle: palette.yellow950,
  signalOnSubtle: palette.yellow400,
  success: palette.green600,
  successSubtle: palette.green950,
  successOnSubtle: palette.green400,
  danger: palette.red600,
  dangerSubtle: palette.red950,
  dangerOnSubtle: palette.red400,
  neutralSubtle: palette.slate800,
  neutralOnSubtle: palette.slate200,
  scrim: 'rgba(2, 6, 23, 0.7)',
};

/** The five meanings a colour can carry — the same as `Tone` on the web. */
export type Tone = 'neutral' | 'info' | 'signal' | 'success' | 'danger';

export function toneColors(colors: Colors, tone: Tone): { bg: string; fg: string } {
  switch (tone) {
    case 'info':
      return { bg: colors.primarySubtle, fg: colors.primaryOnSubtle };
    case 'signal':
      return { bg: colors.signalSubtle, fg: colors.signalOnSubtle };
    case 'success':
      return { bg: colors.successSubtle, fg: colors.successOnSubtle };
    case 'danger':
      return { bg: colors.dangerSubtle, fg: colors.dangerOnSubtle };
    default:
      return { bg: colors.neutralSubtle, fg: colors.neutralOnSubtle };
  }
}

/** 4px steps, like the web's spacing scale. */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const radius = { control: 8, surface: 14, pill: 999 } as const;

export const text = { xs: 12, sm: 14, md: 15, lg: 17, xl: 20, xxl: 24, display: 30 } as const;
