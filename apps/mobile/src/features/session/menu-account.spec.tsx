import AsyncStorage from '@react-native-async-storage/async-storage';
import { Permission } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import MenuScreen from '@/app/(tabs)/menu';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { SessionProvider } from './session-provider';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const TILES = ['Clients', 'Parc matériel', 'Matières', 'Coûts et paie', 'Vue direction'];
const me = (id: string) => ({ id, firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null });
const grant = (permissions: Permission[]) => ({ accesses: [{ profileId: 'p1', profileName: 'Profil', permissions, allWorksites: true, worksiteIds: [] }] });
const tokens = (n: number) => ({ accessToken: `access-${n}`, refreshToken: `refresh-${n}`, expiresIn: 300 });
const tiles = () => TILES.filter((name) => screen.queryByLabelText(name) !== null);

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, tokens(1));
  api.onGet(`${BASE}/auth/me`).reply(200, me('a1'));
  api.onGet(`${BASE}/auth/accounts`).reply(200, [
    { accountId: 'a1', organizationName: 'Société 1', current: true },
    { accountId: 'a2', organizationName: 'Société 2', current: false },
  ]);
  api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.CLIENT_READ, Permission.EQUIPMENT_READ, Permission.WORKSITE_READ, Permission.MATERIAL_READ, Permission.BUDGET_READ]));
});
let queries: QueryClient | undefined;
let view: Awaited<ReturnType<typeof render>> | undefined;
afterEach(async () => {
  // Here, not at the end of the test: one that fails leaves no screen waiting behind it.
  await view?.unmount();
  view = undefined;
  // Its five-minute timers would hold Jest.
  queries?.clear();
  api.restore();
  renewals.restore();
});

/** The cache is left as it is on purpose — the app empties it too: the rights' own key must be enough. */
it('the account changes with the menu open: no tile of the one before stays, not even while the new rights are read', async () => {
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  view = await render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <I18nProvider accountLocale="fr" known>
          <MenuScreen />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(tiles()).toEqual(TILES));

  let answer: () => void = () => undefined;
  api.onGet(`${BASE}/me/access`).reply(() => new Promise((resolve) => (answer = () => resolve([200, grant([Permission.WORKSITE_READ, Permission.MATERIAL_READ])]))));
  renewals.onPost(`${BASE}/auth/switch`).reply(200, { ...tokens(2), user: me('a2') });
  const before = api.history.get.filter((call) => call.url === '/me/access').length;
  await fireEvent.press(await screen.findByLabelText('Passer à Société 2'));
  await waitFor(() => expect(api.history.get.filter((call) => call.url === '/me/access')).toHaveLength(before + 1));
  expect(tiles()).toEqual([]);

  await act(async () => answer());
  await waitFor(() => expect(tiles()).toEqual(['Matières']));
});
