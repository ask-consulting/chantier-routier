import type { IInvitationPreview } from '@chantia/shared';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text } from '@/shared/theme/tokens';
import { AppText, Button, Card, Screen } from '@/shared/ui/kit';
import { acceptWithExistingAccount, acceptWithPassword, previewInvitation, requestInvitationCode } from '../api';
import { invitationError } from '../model/invitation-errors';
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
        <AppText variant="title">Invitation</AppText>
        <AppText variant="muted">Ce lien d’invitation n’est pas valable, ou il n’est plus valable. Demandez-en un nouveau.</AppText>
      </Screen>
    );
  }
  if (!token) {
    // Read on the next turn, out of the navigation state.
    return null;
  }


  const field = [styles.field, { color: colors.fg, borderColor: colors.border, backgroundColor: colors.surfaceRaised }];

  const run = async (work: () => Promise<void>) => {
    setError(null);
    setPending(true);
    try {
      await work();
    } catch (caught) {
      setError(invitationError(caught, way));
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
        setError('Indiquez votre prénom et votre nom.');
        return;
      }
      if (password !== confirmation) {
        setError('Les deux mots de passe ne sont pas identiques.');
        return;
      }
      return run(async () => session.acceptedInvitation(await acceptWithPassword(token, code.trim(), password, name)));
    }
    return run(async () =>
      session.acceptedInvitation(await acceptWithExistingAccount(token, code.trim(), preview?.email ?? '', password)),
    );
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ gap: space.xs, paddingVertical: space.lg }}>
        <AppText variant="title">{preview ? `Rejoindre ${preview.organizationName}` : 'Invitation'}</AppText>
        {preview && <AppText variant="muted">Invitation adressée à {preview.email}</AppText>}
      </View>

      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="muted">Un code à 6 chiffres est envoyé à l’adresse invitée : il accepte l’invitation avec ce lien.</AppText>
        <Button variant="secondary" disabled={!preview || pending} onPress={() => void askCode()}>
          {sent ? 'Renvoyer le code' : 'Recevoir le code'}
        </Button>
        {sent && <AppText variant="small">Si cette invitation est valable, un code vient d’être envoyé à {preview?.email}.</AppText>}
        <TextInput
          value={code}
          onChangeText={(value) => setCode(value.replace(/\D/g, '').slice(0, 6))}
          accessibilityLabel="Code reçu par e-mail"
          placeholder="Code à 6 chiffres"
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
            <AppText variant="muted">Vérifiez votre nom : c’est celui que verront toutes les entreprises où vous travaillez.</AppText>
            <TextInput value={firstName} onChangeText={setFirstName} accessibilityLabel="Prénom" autoComplete="given-name" maxLength={100} style={field} />
            <TextInput value={lastName} onChangeText={setLastName} accessibilityLabel="Nom" autoComplete="family-name" maxLength={100} style={field} />
            <TextInput
              value={password}
              onChangeText={setPassword}
              accessibilityLabel="Choisissez un mot de passe"
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
              style={field}
            />
            <TextInput
              value={confirmation}
              onChangeText={setConfirmation}
              accessibilityLabel="Confirmez le mot de passe"
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
              style={field}
            />
          </>
        ) : (
          <>
            <AppText variant="muted">Connectez-vous avec le mot de passe de votre compte Chantia.</AppText>
            <TextInput value={preview?.email ?? ''} editable={false} accessibilityLabel="Adresse e-mail" style={field} />
            <TextInput
              value={password}
              onChangeText={setPassword}
              accessibilityLabel="Votre mot de passe"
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
          {way === 'new' ? 'Activer mon compte' : 'Rejoindre'}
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
        {way === 'new' ? 'J’ai déjà un compte Chantia' : 'Je n’ai pas encore de compte'}
      </Button>
    </Screen>
  );
}

const styles = StyleSheet.create({
  field: { borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space.md, paddingVertical: space.sm, fontSize: text.md, minHeight: 44 },
});
