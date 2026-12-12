import { ApiError } from '@chantia/shared';
import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { NetworkError } from '@/shared/api/http-client';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text } from '@/shared/theme/tokens';
import { AppText, Button, Card, Screen } from '@/shared/ui/kit';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { keepsUnsent } from '@/shared/offline/device-store';
import { useSession } from '../session-provider';

/** What went wrong, as a message key — never the API's own message, never what was typed. */
export function signInError(error: unknown): string {
  if (error instanceof NetworkError) {
    return error.timedOut ? 'apiErrors.timeout' : 'apiErrors.network';
  }
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return 'signIn.invalidCredentials';
    }
    if (error.status === 429) {
      return 'apiErrors.tooMany';
    }
    if (error.status === 404) {
      return 'signIn.demoUnavailable';
    }
  }
  return 'signIn.failed';
}

/**
 * Signing in on the phone: the same account as on the web. Or the public
 * demonstration — the API's own, reset every day — for whoever wants to look
 * around first.
 */
export function SignInScreen() {
  const colors = useColors();
  const session = useSession();
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<'sign-in' | 'demo' | null>(null);

  // Entries of a session that ended wait on the phone for their account: said, so that they are not typed again.
  const [unsent, setUnsent] = useState(false);
  useEffect(() => {
    let live = true;
    void keepsUnsent().then((kept) => live && setUnsent(kept));
    return () => {
      live = false;
    };
  }, [session.status]);

  const run = async (what: 'sign-in' | 'demo', work: () => Promise<void>) => {
    setError(null);
    setPending(what);
    try {
      await work();
    } catch (caught) {
      setError(t(signInError(caught)));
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
        <AppText variant="muted">{t('signIn.intro')}</AppText>
      </View>
      {session.notice && (
        <View accessibilityRole="alert" accessibilityLiveRegion="polite">
          <AppText variant="small">{t(`signIn.notice.${session.notice}`)}</AppText>
        </View>
      )}
      {session.ended === 'expired' && (
        <View accessibilityRole="alert">
          <AppText variant="small">{t('signIn.sessionEnded')}</AppText>
        </View>
      )}
      {unsent && (
        <View accessibilityLiveRegion="polite">
          <AppText variant="small">{t('signIn.unsentKept')}</AppText>
        </View>
      )}
      <Card style={{ padding: space.lg, gap: space.md }}>
        <TextInput
          value={email}
          onChangeText={setEmail}
          accessibilityLabel={t('signIn.email')}
          placeholder={t('signIn.email')}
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
          accessibilityLabel={t('signIn.password')}
          placeholder={t('signIn.password')}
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
          {pending === 'sign-in' ? t('signIn.submitting') : t('signIn.submit')}
        </Button>
      </Card>
      <Button variant="ghost" disabled={pending !== null} onPress={() => run('demo', session.openDemo)}>
        {pending === 'demo' ? t('signIn.demoOpening') : t('signIn.demo')}
      </Button>
    </Screen>
  );
}

const styles = StyleSheet.create({
  field: { borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space.md, paddingVertical: space.sm, fontSize: text.md, minHeight: 44 },
});
