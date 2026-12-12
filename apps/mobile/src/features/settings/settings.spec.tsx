import { PasswordRule } from '@chantia/shared';
import { StyleSheet } from 'react-native';
import { light } from '@/shared/theme/tokens';
import { ar } from '@/shared/i18n/messages/ar';
import { fr } from '@/shared/i18n/messages/fr';
import { Locale, type IUser } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import * as SecureStore from 'expo-secure-store';
import { apiClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { setPendingWrites } from '@/shared/offline/outbox';
import { ChangePasswordScreen } from './ui/change-password-screen';
import { SettingsScreen } from './ui/settings-screen';

const mockMe = { id: 'u1', firstName: 'Sami', lastName: 'Ben Ali', email: 'sami@example.tn', locale: Locale.FRENCH };
const mockSignOut = jest.fn(async () => undefined);
const mockMeChanged = jest.fn(async () => undefined);
// As the provider's: the work first, the sign-out after it — none when it is refused.
const mockSignOutAfter = async (work: () => Promise<void>) => {
  await work();
  await mockSignOut();
};
jest.mock('@/features/session/session-provider', () => ({
  useSession: () => ({ user: mockMe, signOut: mockSignOut, signOutAfter: mockSignOutAfter, meChanged: mockMeChanged }),
}));
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async () => undefined),
  getItemAsync: jest.fn(async () => null),
  deleteItemAsync: jest.fn(async () => undefined),
}));

let api: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  mockSignOut.mockClear();
  mockMeChanged.mockClear();
  (SecureStore.setItemAsync as jest.Mock).mockClear();
});
afterEach(() => {
  api.restore();
  setPendingWrites('attendance', 0);
});

async function open(what: 'settings' | 'password') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider accountLocale="fr" known>
        {what === 'settings' ? <SettingsScreen /> : <ChangePasswordScreen />}
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe('settings, me', () => {
  it('shows the profile, read only', async () => {
    await open('settings');
    expect(screen.getByText('Sami Ben Ali')).toBeTruthy();
    expect(screen.getByText('sami@example.tn')).toBeTruthy();
    expect(screen.getByText(/changé par un administrateur/)).toBeTruthy();
  });

  it('changes the language at the API first, then speaks it', async () => {
    const answer: Partial<IUser> = { ...mockMe, locale: Locale.ARABIC };
    api.onPatch('/auth/preferences').reply(200, answer);
    await open('settings');

    await fireEvent.press(screen.getByText('العربية'));

    await waitFor(() => expect(mockMeChanged).toHaveBeenCalledWith(answer));
    expect(JSON.parse(api.history.patch[0]?.data as string)).toEqual({ locale: 'ar' });
  });

  it('keeps the language when the API refuses it, and says so', async () => {
    api.onPatch('/auth/preferences').reply(500, {});
    await open('settings');

    await fireEvent.press(screen.getByText('العربية'));

    const said = await screen.findByText('La langue n’a pas pu être enregistrée sur votre compte. Réessayez plus tard.');
    // A warning's colours, never a success's nor an error's (as the web, #703).
    expect(StyleSheet.flatten(said.props.style).color).toBe(light.signalOnSubtle);
    expect(StyleSheet.flatten(screen.getByTestId('language-failed').props.style).backgroundColor).toBe(light.signalSubtle);
    expect(mockMeChanged).not.toHaveBeenCalled();
    expect(screen.getByText('Français')).toBeTruthy();
  });

  it('asks nothing for the language already spoken', async () => {
    await open('settings');
    await fireEvent.press(screen.getByText('Français'));
    expect(api.history.patch).toHaveLength(0);
  });
});

describe('changing the password', () => {
  async function fill(current: string, next: string, confirmation = next) {
    await fireEvent.changeText(screen.getByLabelText('Mot de passe actuel'), current);
    await fireEvent.changeText(screen.getByLabelText('Nouveau mot de passe'), next);
    await fireEvent.changeText(screen.getByLabelText('Confirmez le nouveau mot de passe'), confirmation);
    await fireEvent.press(screen.getByText('Changer le mot de passe'));
  }

  it('sends nothing when the two new ones differ', async () => {
    await open('password');
    await fill('Ancien#2026x', 'Nouveau#2026x', 'Nouveau#2026y');
    expect(screen.getByText('Les deux nouveaux mots de passe ne sont pas identiques.')).toBeTruthy();
    expect(api.history.post).toHaveLength(0);
  });

  it('changes it, then signs out here: the API ended every session, this one too', async () => {
    api.onPost('/auth/change-password').reply(204);
    await open('password');
    await fill('Ancien#2026x', 'Nouveau#2026x');

    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1));
    expect(JSON.parse(api.history.post[0]?.data as string)).toEqual({ currentPassword: 'Ancien#2026x', newPassword: 'Nouveau#2026x' });
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it('a wrong current password is said as such, the session stays, and the fields are emptied', async () => {
    api.onPost('/auth/change-password').reply(400, { message: 'x', errors: [{ field: 'currentPassword', code: 'form.errors.currentPasswordWrong' }] });
    await open('password');
    await fill('Mauvais#2026x', 'Nouveau#2026x');

    expect(await screen.findByText('Le mot de passe actuel n’est pas le bon. S’il est déjà changé, essayez de vous connecter avec le nouveau.')).toBeTruthy();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Mot de passe actuel').props.value).toBe('');
    expect(screen.getByLabelText('Nouveau mot de passe').props.value).toBe('');
    // Refused once: never sent again on its own.
    expect(api.history.post.map((request) => request.url)).toEqual(['/auth/change-password']);
  });

  it.each([
    [429, {}, 'Trop de tentatives. Réessayez dans une minute.'],
    [400, { message: 'x', errors: [{ field: 'newPassword', code: 'form.errors.password.common' }] }, 'Ce mot de passe est trop courant. Choisissez-en un autre.'],
    [400, { message: 'x', errors: [{ field: 'newPassword', code: 'form.errors.password.minLength' }] }, 'Le nouveau mot de passe doit faire 10 caractères au moins.'],
    // A rule this app does not know: said in general, never in the API's words.
    [400, { message: 'x', errors: [{ field: 'newPassword', code: 'form.errors.password.tomorrow' }] }, 'Ce mot de passe ne suit pas les règles.'],
  ])('a %i has its own words', async (status, body, words) => {
    api.onPost('/auth/change-password').reply(status, body);
    await open('password');
    await fill('Ancien#2026x', 'motdepasse123');

    expect(await screen.findByText(words)).toBeTruthy();
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it('says what is not sent yet would be lost', async () => {
    setPendingWrites('attendance', 3);
    await open('password');
    expect(screen.getByText('3 saisies pas encore envoyées seront perdues. Attendez le réseau pour les envoyer.')).toBeTruthy();
  });
});

describe('the password rules the API may name', () => {
  it.each(Object.values(PasswordRule))('« %s » has its own words, in French and in Arabic', (rule) => {
    const words = (messages: typeof fr | typeof ar) => (messages.settings.password.broken as Record<string, string | undefined>)[rule];
    expect(words(fr)).toBeTruthy();
    expect(words(ar)).toBeTruthy();
  });
});
