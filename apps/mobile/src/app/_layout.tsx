import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';
import { dark, light } from '@/shared/theme/tokens';

/**
 * The app's frame: the five tabs, and what opens over them — the « + » sheet
 * and a worksite's page.
 *
 * React Navigation's own theme is fed Chantia's colours, so the headers and the
 * tab bar follow the phone's light or dark setting with the rest of the app.
 */
export default function RootLayout() {
  const scheme = useColorScheme();
  const colors = scheme === 'dark' ? dark : light;
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: {
      ...base.colors,
      primary: colors.primary,
      background: colors.surface,
      card: colors.surfaceRaised,
      text: colors.fg,
      border: colors.border,
    },
  };

  return (
    <ThemeProvider value={theme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="worksites/[id]" options={{ headerShown: false }} />
        <Stack.Screen
          name="compose"
          options={{
            title: 'Ajouter',
            presentation: 'formSheet',
            sheetAllowedDetents: [0.6],
            sheetGrabberVisible: true,
            headerShown: false,
          }}
        />
      </Stack>
    </ThemeProvider>
  );
}
