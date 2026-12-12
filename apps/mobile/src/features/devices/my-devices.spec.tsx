import { deviceOf, type ISessionDevice } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import * as SecureStore from 'expo-secure-store';
import { apiClient, appUserAgent } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { setPendingWrites } from '@/shared/offline/outbox';
import { MyDevicesScreen } from './my-devices-screen';

const mockSignOut = jest.fn(async () => undefined);
jest.mock('@/features/session/session-provider', () => ({ useSession: () => ({ signOut: mockSignOut }) }));
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async () => undefined),
  getItemAsync: jest.fn(async () => null),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const now = Date.now();
const here: ISessionDevice = {
  id: '11111111-1111-4111-8111-111111111111',
  client: 'chantia',
  system: 'android',
  organizationName: 'Ellouze BTP',
  since: new Date(now - 3 * 86_400_000).toISOString(),
  lastActiveAt: new Date(now - 60_000).toISOString(),
  current: true,
};
const laptop: ISessionDevice = { ...here, id: '22222222-2222-4222-8222-222222222222', client: 'chrome', system: 'windows', organizationName: 'Sotrapi', current: false };
const odd: ISessionDevice = { ...laptop, id: '33333333-3333-4333-8333-333333333333', client: null, system: null };

let api: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  mockSignOut.mockClear();
  (SecureStore.setItemAsync as jest.Mock).mockClear();
});
afterEach(() => {
  api.restore();
  setPendingWrites('attendance', 0);
});

async function open(locale: 'fr' | 'ar' = 'fr') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider accountLocale={locale} known>
        <MyDevicesScreen />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe('my devices on the phone', () => {
  it('lists the devices from the closed list — an unknown one said so — this phone marked', async () => {
    api.onGet('/auth/sessions').reply(200, [here, laptop, odd]);
    await open();
    expect(await screen.findByText('Chantia mobile · Android')).toBeTruthy();
    expect(screen.getByText('Chrome · Windows')).toBeTruthy();
    expect(screen.getByText('Appareil inconnu')).toBeTruthy();
    expect(screen.getByText('Ce téléphone')).toBeTruthy();
    expect(screen.getAllByText('Sotrapi')).toHaveLength(2);
  });

  it('says it in Arabic too', async () => {
    api.onGet('/auth/sessions').reply(200, [here, odd]);
    await open('ar');
    expect(await screen.findByText('تطبيقة Chantia · Android')).toBeTruthy();
    expect(screen.getByText('جهاز ما نعرفوهش')).toBeTruthy();
  });

  it('signs another device out after a confirmation in place, and reads the list again — this phone stays signed in', async () => {
    api.onGet('/auth/sessions').replyOnce(200, [here, laptop]).onGet('/auth/sessions').reply(200, [here]);
    api.onDelete(`/auth/sessions/${laptop.id}`).reply(204);
    await open();

    await fireEvent.press(await screen.findByLabelText('Déconnecter Chrome · Windows'));
    expect(screen.getByText(/Chrome · Windows devra se reconnecter/)).toBeTruthy();
    expect(api.history.delete).toHaveLength(0);
    await fireEvent.press(screen.getByText('Oui, déconnecter'));

    await waitFor(() => expect(screen.queryByText('Chrome · Windows')).toBeNull());
    expect(api.history.delete.map((request) => request.url)).toEqual([`/auth/sessions/${laptop.id}`]);
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it('signs out here when this phone is the one ended', async () => {
    api.onGet('/auth/sessions').reply(200, [here, laptop]);
    await open();

    await fireEvent.press(await screen.findByLabelText('Déconnecter Chantia mobile · Android'));
    expect(screen.getByText('Vous serez déconnecté de ce téléphone.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Oui, déconnecter'));

    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1));
    // The ordinary sign-out ends the session at the API: no revocation of its own first.
    expect(api.history.delete).toHaveLength(0);
  });

  it('reads a date ahead of the phone as now, never as to come', async () => {
    api.onGet('/auth/sessions').reply(200, [{ ...here, since: new Date(Date.now() + 3_600_000).toISOString() }]);
    await open();
    expect(await screen.findByText(/^Connecté à l'instant/)).toBeTruthy();
  });

  it('lets nothing else be signed out while one is on its way', async () => {
    api.onGet('/auth/sessions').reply(200, [here, laptop, odd]);
    let answer: (value: [number]) => void = () => undefined;
    api.onDelete(`/auth/sessions/${laptop.id}`).reply(() => new Promise((resolve) => (answer = resolve)));
    await open();

    await fireEvent.press(await screen.findByLabelText('Déconnecter Chrome · Windows'));
    await fireEvent.press(screen.getByText('Oui, déconnecter'));

    await waitFor(() => expect(screen.getByLabelText('Déconnecter Appareil inconnu')).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Déconnecter tous les autres appareils' })).toBeDisabled();
    answer([204]);
    await waitFor(() => expect(screen.getByLabelText('Déconnecter Appareil inconnu')).toBeEnabled());
  });

  it('says what is not sent yet would be lost, before this phone is signed out', async () => {
    setPendingWrites('attendance', 2);
    api.onGet('/auth/sessions').reply(200, [here, laptop]);
    await open();

    await fireEvent.press(await screen.findByLabelText('Déconnecter Chantia mobile · Android'));
    expect(screen.getByText(/2 saisies pas encore envoyées seront perdues/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Annuler'));
    expect(api.history.delete).toHaveLength(0);
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it('signs every other device out; a 429 has its own words; the list is read again after a failure', async () => {
    api.onGet('/auth/sessions').reply(200, [here, laptop]);
    api.onPost('/auth/sessions/revoke-others').reply(429, {});
    await open();

    await fireEvent.press(await screen.findByText('Déconnecter tous les autres appareils'));
    await fireEvent.press(screen.getByText('Oui, déconnecter'));

    expect(await screen.findByText('Trop de tentatives. Réessayez dans une minute.')).toBeTruthy();
    await waitFor(() => expect(api.history.get).toHaveLength(2));
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it('no answer: perhaps done, never « failed » — the list is read again', async () => {
    api.onGet('/auth/sessions').reply(200, [here, laptop]);
    api.onPost('/auth/sessions/revoke-others').timeout();
    await open();

    await fireEvent.press(await screen.findByText('Déconnecter tous les autres appareils'));
    await fireEvent.press(screen.getByText('Oui, déconnecter'));

    expect(await screen.findByText('Pas de réponse : c’est peut-être fait. La liste est relue : vérifiez avant de recommencer.')).toBeTruthy();
    await waitFor(() => expect(api.history.get).toHaveLength(2));
  });

  it('keeps nothing of it outside memory', async () => {
    api.onGet('/auth/sessions').reply(200, [here, laptop]);
    await open();
    await screen.findByText('Chrome · Windows');
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it('names the app so that the closed list knows it', () => {
    expect(deviceOf(appUserAgent('android', '1.0.0'))).toEqual({ client: 'chantia', system: 'android' });
    expect(deviceOf(appUserAgent('ios', '1.0.0'))).toEqual({ client: 'chantia', system: 'ios' });
  });
});
