import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';
import { SessionProvider, useSession } from '@/features/session/session-provider';
import { dark, light } from '@/shared/theme/tokens';

// The splash screen stays until the stored session is known: no blank frame,
// and no sign-in screen flashing before a session that is in fact restored.
void SplashScreen.preventAutoHideAsync();

/**
 * The app's frame: the five tabs, and what opens over them — the « + » sheet,
 * a worksite's page, and the screens the tabs lead to.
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
      <SessionProvider>
        <Screens />
      </SessionProvider>
    </ThemeProvider>
  );
}

/**
 * Signed in, the app; signed out, the sign-in screen alone. The guards are
 * the session's: when it ends — signed out, expired, revoked — the protected
 * screens leave the navigation, history included, and nothing of the
 * previous account stays one « back » away.
 */
function Screens() {
  const { status } = useSession();
  useEffect(() => {
    if (status !== 'loading') {
      void SplashScreen.hideAsync();
    }
  }, [status]);
  if (status === 'loading') {
    return null;
  }
  const signedIn = status === 'signed-in';
  return (
    <Stack>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="sign-in" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="worksites/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="publish" options={{ title: 'Nouvelle publication', headerBackTitle: 'Retour' }} />
        <Stack.Screen name="expense" options={{ title: 'Nouvelle dépense', headerBackTitle: 'Retour' }} />
        <Stack.Screen name="delivery" options={{ title: 'Réception', headerBackTitle: 'Retour' }} />
        <Stack.Screen name="posts/[id]" options={{ title: 'Commentaires', headerBackTitle: 'Retour' }} />
        <Stack.Screen name="notifications" options={{ title: 'Notifications', headerBackTitle: 'Retour' }} />
        <Stack.Screen name="team/[id]" options={{ title: 'Fiche ouvrier', headerBackTitle: 'Équipe' }} />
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
      </Stack.Protected>
    </Stack>
  );
}
