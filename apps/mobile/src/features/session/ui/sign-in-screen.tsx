import { ApiError } from '@chantia/shared';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { NetworkError } from '@/shared/api/http-client';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text } from '@/shared/theme/tokens';
import { AppText, Button, Card, Screen } from '@/shared/ui/kit';
import { useSession } from '../session-provider';

/** What went wrong, in words — never the API's own message, never what was typed. */
export function signInError(error: unknown): string {
  if (error instanceof NetworkError) {
    return error.timedOut ? 'Le serveur ne répond pas. Réessayez dans un instant.' : 'Pas de connexion. Vérifiez le réseau.';
  }
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return 'Adresse ou mot de passe incorrect.';
    }
    if (error.status === 429) {
      return 'Trop d’essais. Réessayez dans un quart d’heure.';
    }
    if (error.status === 404) {
      return 'La démonstration n’est pas disponible.';
    }
  }
  return 'La connexion a échoué. Réessayez.';
}

/**
 * Signing in on the phone: the same account as on the web. Or the public
 * demonstration — the API's own, reset every day — for whoever wants to look
 * around first.
 */
export function SignInScreen() {
  const colors = useColors();
  const session = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<'sign-in' | 'demo' | null>(null);

  const run = async (what: 'sign-in' | 'demo', work: () => Promise<void>) => {
    setError(null);
    setPending(what);
    try {
      await work();
    } catch (caught) {
      setError(signInError(caught));
      // Whatever happened, the password is not kept on screen.
      setPassword('');
    } finally {
      setPending(null);
    }
  };

  const field = [styles.field, { color: colors.fg, borderColor: colors.border, backgroundColor: colors.surfaceRaised }];
  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ gap: space.xs, paddingVertical: space.xl }}>
        <AppText variant="display">Chantia</AppText>
        <AppText variant="muted">Connectez-vous avec le compte de votre entreprise.</AppText>
      </View>
      {session.ended === 'expired' && (
        <View accessibilityRole="alert">
          <AppText variant="small">Votre session a pris fin. Reconnectez-vous.</AppText>
        </View>
      )}
      <Card style={{ padding: space.lg, gap: space.md }}>
        <TextInput
          value={email}
          onChangeText={setEmail}
          accessibilityLabel="Adresse e-mail"
          placeholder="Adresse e-mail"
          placeholderTextColor={colors.fgSubtle}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          keyboardType="email-address"
          textContentType="username"
          style={field}
        />
        <TextInput
          value={password}
          onChangeText={setPassword}
          accessibilityLabel="Mot de passe"
          placeholder="Mot de passe"
          placeholderTextColor={colors.fgSubtle}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          style={field}
        />
        {error && (
          <View accessibilityRole="alert">
            <AppText variant="small" style={{ color: colors.danger }}>
              {error}
            </AppText>
          </View>
        )}
        <Button
          variant="primary"
          disabled={pending !== null || !email.trim() || !password}
          onPress={() => run('sign-in', () => session.signIn(email, password))}
        >
          {pending === 'sign-in' ? 'Connexion…' : 'Se connecter'}
        </Button>
      </Card>
      <Button variant="ghost" disabled={pending !== null} onPress={() => run('demo', session.openDemo)}>
        {pending === 'demo' ? 'Ouverture…' : 'Découvrir la démonstration'}
      </Button>
    </Screen>
  );
}

const styles = StyleSheet.create({
  field: { borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space.md, paddingVertical: space.sm, fontSize: text.md, minHeight: 44 },
});
