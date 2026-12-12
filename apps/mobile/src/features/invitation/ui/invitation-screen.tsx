import type { IInvitationPreview } from '@chantia/shared';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text } from '@/shared/theme/tokens';
import { AppText, Button, Card, Screen } from '@/shared/ui/kit';
import { acceptWithExistingAccount, acceptWithPassword, previewInvitation, requestInvitationCode } from '../api';
import { invitationError, unanswered } from '../model/invitation-errors';
import { invitationTokenFrom } from '../model/invitation-link';

type Way = 'new' | 'existing';

/**
 * Accepting an invitation on the phone, from `chantia://invitation#<token>`.
 *
 * Expo Router keeps a link's fragment in the route's params (`params['#']`),
 * so the token arrives in the navigation state, readable by any screen. It
 * is read once, copied into this screen's own state, and the param is wiped
 * at once (`router.setParams({ '#': undefined })`): from then on it lives in
 * this screen's memory only — never in the navigation, never on disk. The
 * code that accepts goes to the invited address by mail; the two ways are the
 * web's: a new password (and the name, confirmed), or the account the person
 * already has.
 */
export function InvitationScreen({ url }: { url?: string | null }) {
  const linked = Linking.useURL();
  const [token, setToken] = useState<string | null>(null);
  const candidate = invitationTokenFrom(url ?? linked);

  // Copied once, as the screen renders — then kept, whatever the link becomes.
  if (candidate && !token) {
    setToken(candidate);
  }
  useEffect(() => {
    // Out of the navigation state, whatever it held.
    router.setParams({ '#': undefined } as never);
  }, [token]);
  const colors = useColors();
  const { t } = useI18n();
  const session = useSession();
  const [preview, setPreview] = useState<IInvitationPreview | null>(null);
  const [dead, setDead] = useState(false);
  const [way, setWay] = useState<Way>('new');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // An acceptance sent from here had no answer: it may have been taken, and the link with it.
  const [unsure, setUnsure] = useState(false);

  useEffect(() => {
    if (!token) {
      return;
    }
    let live = true;
    previewInvitation(token)
      .then((found) => {
        if (live) {
          setPreview(found);
          setFirstName(found.firstName);
          setLastName(found.lastName);
        }
      })
      .catch(() => live && setDead(true));
    return () => {
      live = false;
    };
  }, [token]);

  if ((!token && !candidate) || dead) {
    return (
      <Screen edges={['top', 'bottom']}>
        <AppText variant="title">{t('invitation.title')}</AppText>
        <AppText variant="muted">{t('invitation.dead')}</AppText>
      </Screen>
    );
  }
  if (!token) {
    // Read on the next turn, out of the navigation state.
    return null;
  }


  const field = [styles.field, { color: colors.fg, borderColor: colors.border, backgroundColor: colors.surfaceRaised }];

  const run = async (work: () => Promise<void>, accepting = false) => {
    setError(null);
    setPending(true);
    try {
      await work();
    } catch (caught) {
      if (accepting && unanswered(caught)) {
        setUnsure(true);
        setError(t('invitation.errors.noAnswer'));
      } else {
        setError(t(invitationError(caught, way, accepting && unsure)));
      }
      setPassword('');
      setConfirmation('');
    } finally {
      setPending(false);
    }
  };

  const askCode = () =>
    run(async () => {
      await requestInvitationCode(token);
      setSent(true);
    });

  const accept = () => {
    if (way === 'new') {
      const name = { firstName: firstName.trim(), lastName: lastName.trim() };
      if (!name.firstName || !name.lastName) {
        setError(t('invitation.nameMissing'));
        return;
      }
      if (password !== confirmation) {
        setError(t('invitation.passwordsDiffer'));
        return;
      }
      return run(async () => session.acceptedInvitation(await acceptWithPassword(token, code.trim(), password, name)), true);
    }
    return run(async () => session.acceptedInvitation(await acceptWithExistingAccount(token, code.trim(), preview?.email ?? '', password)), true);
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ gap: space.xs, paddingVertical: space.lg }}>
        <AppText variant="title">{preview ? t('invitation.join', { name: preview.organizationName }) : t('invitation.title')}</AppText>
        {preview && <AppText variant="muted">{t('invitation.addressedTo', { email: preview.email })}</AppText>}
      </View>

      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="muted">{t('invitation.codeIntro')}</AppText>
        <Button variant="secondary" disabled={!preview || pending} onPress={() => void askCode()}>
          {sent ? t('invitation.resendCode') : t('invitation.getCode')}
        </Button>
        {sent && <AppText variant="small">{t('invitation.codeSent', { email: preview?.email ?? '' })}</AppText>}
        <TextInput
          value={code}
          onChangeText={(value) => setCode(value.replace(/\D/g, '').slice(0, 6))}
          accessibilityLabel={t('invitation.codeLabel')}
          placeholder={t('invitation.codePlaceholder')}
          placeholderTextColor={colors.fgSubtle}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="sms-otp"
          maxLength={6}
          style={field}
        />
      </Card>

      <Card style={{ padding: space.lg, gap: space.md }}>
        {way === 'new' ? (
          <>
            <AppText variant="muted">{t('invitation.checkName')}</AppText>
            <TextInput value={firstName} onChangeText={setFirstName} accessibilityLabel={t('invitation.firstName')} autoComplete="given-name" maxLength={100} style={field} />
            <TextInput value={lastName} onChangeText={setLastName} accessibilityLabel={t('invitation.lastName')} autoComplete="family-name" maxLength={100} style={field} />
            <TextInput
              value={password}
              onChangeText={setPassword}
              accessibilityLabel={t('invitation.choosePassword')}
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
              style={field}
            />
            <TextInput
              value={confirmation}
              onChangeText={setConfirmation}
              accessibilityLabel={t('invitation.confirmPassword')}
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
              style={field}
            />
          </>
        ) : (
          <>
            <AppText variant="muted">{t('invitation.existingIntro')}</AppText>
            <TextInput value={preview?.email ?? ''} editable={false} accessibilityLabel={t('invitation.email')} style={field} />
            <TextInput
              value={password}
              onChangeText={setPassword}
              accessibilityLabel={t('invitation.yourPassword')}
              secureTextEntry
              autoComplete="current-password"
              textContentType="password"
              style={field}
            />
          </>
        )}
        {error && (
          <View accessibilityRole="alert">
            <AppText variant="small" style={{ color: colors.danger }}>
              {error}
            </AppText>
          </View>
        )}
        <Button variant="primary" disabled={!preview || pending || code.length !== 6 || !password} onPress={() => void accept()}>
          {way === 'new' ? t('invitation.activate') : t('invitation.joinShort')}
        </Button>
      </Card>

      <Button
        variant="ghost"
        onPress={() => {
          setWay(way === 'new' ? 'existing' : 'new');
          setError(null);
          setPassword('');
          setConfirmation('');
        }}
      >
        {way === 'new' ? t('invitation.haveAccount') : t('invitation.noAccount')}
      </Button>
    </Screen>
  );
}

const styles = StyleSheet.create({
  field: { borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space.md, paddingVertical: space.sm, fontSize: text.md, minHeight: 44 },
});
