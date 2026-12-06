import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { Text } from 'react-native';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { currentAccessToken } from '@/shared/api/session';
import { SessionProvider, useSession } from '@/features/session/session-provider';
import { invitationError } from './model/invitation-errors';
import { InvitationScreen } from './ui/invitation-screen';
import { ApiError } from '@chantia/shared';
import { resetMocks, router } from '@/test/mocks';

jest.mock('expo-linking', () => ({ useURL: () => null }));
jest.mock('expo-splash-screen', () => ({ hideAsync: jest.fn(async () => undefined), preventAutoHideAsync: jest.fn(async () => true) }));

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const TOKEN = 'aB3xK9-qZ_7mN2pL5rT8vW1yC4';
const LINK = `chantia://invitation#${TOKEN}`;
const PREVIEW = { firstName: 'Amine', lastName: 'Ben Salah', email: 'amine@b.tn', organizationName: 'Sfax Travaux' };
const ME = { id: 'u1', firstName: 'Mohamed Amine', lastName: 'Ben Salah', email: 'amine@b.tn' };
const opened = { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300, user: ME, currency: 'TND' };

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(() => {
  resetMocks();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

function Probe() {
  const { status, user } = useSession();
  return <Text testID="probe">{`${status}|${user?.firstName ?? ''}`}</Text>;
}

async function open(url: string = LINK) {
  await render(
    <SessionProvider>
      <InvitationScreen url={url} />
      <Probe />
    </SessionProvider>,
  );
}

describe('accepting an invitation on the phone (PR4)', () => {
  it('says a link that is not an invitation’s, and asks the API nothing', async () => {
    await open(`chantia://session#${TOKEN}`);
    expect(await screen.findByText(/n’est pas valable/)).toBeTruthy();
    expect(api.history.post).toHaveLength(0);
  });

  it('shows the invitation, sends the code to the invited address — the token in the body only', async () => {
    api.onPost(`${BASE}/auth/invitation/preview`, { token: TOKEN }).reply(200, PREVIEW);
    api.onPost(`${BASE}/auth/invitation/code`, { token: TOKEN }).reply(202);
    await open();

    expect(await screen.findByText('Rejoindre Sfax Travaux')).toBeTruthy();
    expect(screen.getByLabelText('Prénom').props.value).toBe('Amine');
    await fireEvent.press(screen.getByText('Recevoir le code'));

    expect(await screen.findByText(/un code vient d’être envoyé à amine@b.tn/)).toBeTruthy();
    for (const call of api.history.post) {
      expect(call.url).not.toContain(TOKEN);
      expect(call.headers?.Authorization).toBeUndefined();
    }
  });

  it('activates a new account with the code, the password and the name as corrected — signed in', async () => {
    api.onPost(`${BASE}/auth/invitation/preview`).reply(200, PREVIEW);
    api
      .onPost(`${BASE}/auth/accept-invitation`, {
        token: TOKEN,
        code: '042517',
        password: 'Mot-De-Passe-42!',
        firstName: 'Mohamed Amine',
        lastName: 'Ben Salah',
      })
      .reply(200, opened);
    await open();
    await screen.findByText('Rejoindre Sfax Travaux');

    await fireEvent.changeText(screen.getByLabelText('Code reçu par e-mail'), '04 25-17');
    await fireEvent.changeText(screen.getByLabelText('Prénom'), '  Mohamed Amine ');
    await fireEvent.changeText(screen.getByLabelText('Choisissez un mot de passe'), 'Mot-De-Passe-42!');
    await fireEvent.changeText(screen.getByLabelText('Confirmez le mot de passe'), 'Mot-De-Passe-42!');
    await fireEvent.press(screen.getByText('Activer mon compte'));

    await waitFor(() => expect(screen.getByTestId('probe').props.children).toBe('signed-in|Mohamed Amine'));
    expect(currentAccessToken()).toBe('access-1');
    expect(mockStore.get('chantia.session.refresh')).toBe('refresh-1');
  });

  it('catches two different passwords before asking the API', async () => {
    api.onPost(`${BASE}/auth/invitation/preview`).reply(200, PREVIEW);
    await open();
    await screen.findByText('Rejoindre Sfax Travaux');

    await fireEvent.changeText(screen.getByLabelText('Code reçu par e-mail'), '042517');
    await fireEvent.changeText(screen.getByLabelText('Choisissez un mot de passe'), 'Mot-De-Passe-42!');
    await fireEvent.changeText(screen.getByLabelText('Confirmez le mot de passe'), 'Mot-De-Passe-43!');
    await fireEvent.press(screen.getByText('Activer mon compte'));

    expect(await screen.findByText('Les deux mots de passe ne sont pas identiques.')).toBeTruthy();
    expect(api.history.post.filter((call) => call.url === '/auth/accept-invitation')).toHaveLength(0);
  });

  it('joins with the account one already has, at the invitation’s address', async () => {
    api.onPost(`${BASE}/auth/invitation/preview`).reply(200, PREVIEW);
    api
      .onPost(`${BASE}/auth/accept-invitation/existing-account`, { token: TOKEN, code: '042517', email: 'amine@b.tn', password: 'Mon-Mot-42!' })
      .reply(200, opened);
    await open();
    await screen.findByText('Rejoindre Sfax Travaux');

    await fireEvent.press(screen.getByText('J’ai déjà un compte Chantia'));
    await fireEvent.changeText(screen.getByLabelText('Code reçu par e-mail'), '042517');
    await fireEvent.changeText(screen.getByLabelText('Votre mot de passe'), 'Mon-Mot-42!');
    await fireEvent.press(screen.getByText('Rejoindre'));

    await waitFor(() => expect(screen.getByTestId('probe').props.children).toBe('signed-in|Mohamed Amine'));
  });

  it('says a refused code on its own, and clears the password', async () => {
    api.onPost(`${BASE}/auth/invitation/preview`).reply(200, PREVIEW);
    api.onPost(`${BASE}/auth/accept-invitation`).reply(401, { message: 'x', errors: [{ field: 'code', code: 'invitation.errors.code', message: '' }] });
    await open();
    await screen.findByText('Rejoindre Sfax Travaux');

    await fireEvent.changeText(screen.getByLabelText('Code reçu par e-mail'), '000000');
    await fireEvent.changeText(screen.getByLabelText('Choisissez un mot de passe'), 'Mot-De-Passe-42!');
    await fireEvent.changeText(screen.getByLabelText('Confirmez le mot de passe'), 'Mot-De-Passe-42!');
    await fireEvent.press(screen.getByText('Activer mon compte'));

    expect(await screen.findByText(/Ce code est incorrect/)).toBeTruthy();
    expect(screen.getByLabelText('Choisissez un mot de passe').props.value).toBe('');
    // A 401 here is the answer, not a session to renew.
    expect(renewals.history.post).toHaveLength(0);
  });

  it('wipes the token from the navigation once read — kept in the screen’s memory only', async () => {
    api.onPost(`${BASE}/auth/invitation/preview`, { token: TOKEN }).reply(200, PREVIEW);
    await open();

    expect(await screen.findByText('Rejoindre Sfax Travaux')).toBeTruthy();
    // Expo Router keeps the fragment in the route's params: wiped from there.
    expect(router.setParams).toHaveBeenCalledWith({ '#': undefined });
    // And the screen still holds it: the code goes out for this invitation.
    api.onPost(`${BASE}/auth/invitation/code`, { token: TOKEN }).reply(202);
    await fireEvent.press(screen.getByText('Recevoir le code'));
    expect(await screen.findByText(/un code vient d’être envoyé/)).toBeTruthy();
  });

  it('says a dead invitation as such', async () => {
    api.onPost(`${BASE}/auth/invitation/preview`).reply(401, {});
    await open();
    expect(await screen.findByText(/n’est plus valable/)).toBeTruthy();
  });

  it('words each refusal, never with what was typed', () => {
    const field = (code: string) => new ApiError(401, 'Mot-De-Passe-42!', [{ field: 'code', code, message: '' }]);
    expect(invitationError(field('invitation.errors.tooManyCodeTries'), 'new')).toMatch(/Trop d’essais/);
    expect(invitationError(new ApiError(429, 'x'), 'new')).toMatch(/Trop de demandes/);
    expect(invitationError(new ApiError(403, 'x'), 'existing')).toMatch(/désactivé/);
    expect(invitationError(new ApiError(401, 'x'), 'existing')).toMatch(/Mot de passe incorrect/);
    expect(invitationError(new ApiError(400, 'x', [{ field: 'password', code: 'form.errors.password.minLength', message: '' }]), 'new')).toMatch(/règles/);
    expect(invitationError(new Error('Mot-De-Passe-42!'), 'new')).not.toContain('Mot-De-Passe-42!');
  });
});
