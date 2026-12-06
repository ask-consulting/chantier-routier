import { DEFAULT_MIN_PASSWORD_LENGTH } from '@chantia/shared';
import { useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { usePendingWrites } from '@/shared/offline/outbox';
import { radius, space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Card, Screen } from '@/shared/ui/kit';
import { changePassword } from '../api';
import { passwordError } from '../model/password-error';

/**
 * Changing the password. The API proves the current one, then revokes every
 * session of the person, this phone's included, and gives none back: so the
 * person is signed out here and signs in again with the new one — left before
 * the request goes, as any sign-out (`signOutAfter`). Said before, with what is
 * not sent yet and would be lost. Nothing typed is kept: no mutation cache,
 * the fields emptied whatever the answer.
 */
export function ChangePasswordScreen() {
  const { t } = useI18n();
  const colors = useColors();
  const { signOutAfter } = useSession();
  const unsent = usePendingWrites();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // Two presses in one frame: the state is not there yet, this is.
  const sending = useRef(false);
  const field = [styles.field, { color: colors.fg, borderColor: colors.border, backgroundColor: colors.surfaceRaised }];

  const submit = async () => {
    if (sending.current) {
      return;
    }
    setError(null);
    if (next !== confirmation) {
      setError(t('settings.password.differ'));
      return;
    }
    const body = { currentPassword: current, newPassword: next };
    setCurrent('');
    setNext('');
    setConfirmation('');
    setPending(true);
    sending.current = true;
    try {
      // Every session goes at the API, this one too: signed out here as well.
      await signOutAfter(() => changePassword(body), { done: 'passwordChanged', unsure: 'passwordUnsure' });
    } catch (failure) {
      setError(t(passwordError(failure), { min: DEFAULT_MIN_PASSWORD_LENGTH }));
    } finally {
      sending.current = false;
      setPending(false);
    }
  };

  return (
    <Screen>
      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="muted">{t('settings.password.intro')}</AppText>
        {unsent > 0 && (
          <AppText variant="small" style={{ color: colors.danger }}>
            {t('settings.password.unsent', { count: unsent })}
          </AppText>
        )}
        <TextInput
          value={current}
          onChangeText={setCurrent}
          accessibilityLabel={t('settings.password.current')}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          maxLength={255}
          style={field}
        />
        <TextInput
          value={next}
          onChangeText={setNext}
          accessibilityLabel={t('settings.password.new')}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          maxLength={255}
          style={field}
        />
        <TextInput
          value={confirmation}
          onChangeText={setConfirmation}
          accessibilityLabel={t('settings.password.confirm')}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          maxLength={255}
          style={field}
        />
        <AppText variant="small">{t('settings.password.rules', { min: DEFAULT_MIN_PASSWORD_LENGTH })}</AppText>
        {error && (
          <View accessibilityRole="alert">
            <AppText variant="small" style={{ color: colors.danger }}>
              {error}
            </AppText>
          </View>
        )}
        <Button variant="primary" disabled={pending || !current || !next || !confirmation} onPress={() => void submit()}>
          {t('settings.password.submit')}
        </Button>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  // As the invitation's fields.
  field: { borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space.md, paddingVertical: space.sm, fontSize: text.md, minHeight: 44 },
});
