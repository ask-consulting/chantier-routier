import AsyncStorage from '@react-native-async-storage/async-storage';
import { ClientType, Permission, type IClient } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import type { ReactElement } from 'react';
import MenuScreen from '@/app/(tabs)/menu';
import ClientRoute from '@/app/clients/[id]';
import { SessionProvider } from '@/features/session/session-provider';
import { MY_ACCESS_KEY } from '@/features/session/use-permission';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { reopen } from '@/shared/offline/device-store';
import { resetMocks, router, searchParams } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { clientsQuery } from './model';
import { clientsKey } from './queries';
import { ClientScreen, ClientsScreen } from './ui/clients-screen';

// The route's redirect, seen as a text: the shared setup has no Redirect.
jest.mock('expo-router', () => {
  const mocks = jest.requireActual<typeof import('@/test/mocks')>('@/test/mocks');
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { router: mocks.router, Link: 'Link', useLocalSearchParams: () => mocks.searchParams, Redirect: ({ href }: { href: string }) => <Text>{`redirect ${href}`}</Text> };
});
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };
const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** As the API answers: an address, notes, an organization — none goes past the reading. */
const clientOf = (n: number, name: string): IClient =>
  ({
    id: idOf(n),
    organizationId: 'org-1',
    type: n % 2 ? ClientType.LEGAL_ENTITY : ClientType.INDIVIDUAL,
    firstName: null,
    lastName: null,
    legalName: name,
    displayName: name,
    billingAddress: { line1: '12 rue Habib Thameur', line2: null, postalCode: '3000', city: 'Sfax', country: 'TN' },
    notes: 'Payeur lent',
    iban: 'TN59 1000',
    contacts: [{ id: `k${n}`, firstName: 'Hela', lastName: 'Trabelsi', position: 'Secrétaire générale', mobilePhone: '+216 98 123 456', landlinePhone: null, email: 'hela@sfax.tn', isPrimary: true }],
  }) as unknown as IClient;
/** 25 clients: a first page of 20, a second of 5. */
const ALL = Array.from({ length: 25 }, (_, i) => clientOf(i + 1, `Client ${String(i + 1).padStart(2, '0')}`));
const grant = (permissions: Permission[]) => ({ accesses: [{ profileId: 'p1', profileName: 'Bureau', permissions, allWorksites: true, worksiteIds: [] }] });

let api: MockAdapter;
let renewals: MockAdapter;
let queries: QueryClient;
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  reopen(ME.id);
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.CLIENT_READ]));
  api.onGet(`${BASE}/my-worksites`).reply(200, []);
  // The API's own paging: page and limit as asked, the total of what matches.
  api.onGet(/\/clients\?/).reply((config) => {
    const params = new URLSearchParams(config.url!.split('?')[1]);
    const page = Number(params.get('page'));
    const limit = Number(params.get('limit'));
    const search = params.get('search');
    const matching = search ? ALL.filter((one) => one.displayName.includes(search)) : ALL;
    return [200, { items: matching.slice((page - 1) * limit, page * limit), total: matching.length, page, limit }];
  });
  api.onGet(`${BASE}/clients/${idOf(7)}`).reply(200, clientOf(7, 'Commune de Sfax'));
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

async function open(node: ReactElement = <ClientsScreen />) {
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <I18nProvider accountLocale="fr" known>
          {node}
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const listAsked = () => api.history.get.filter((request) => request.url?.includes('/clients?')).map((request) => request.url!);
const raw = async () => JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));
const name = (text: string) => `\u2068${text}\u2069`;

describe('the company’s clients, read only, online only', () => {
  it('by name, twenty a page as the API cuts them — « Voir plus » asks its next page', async () => {
    const view = await open();
    expect(await screen.findByText(name('Client 01'))).toBeTruthy();
    expect(screen.getByText(name('Client 20'))).toBeTruthy();
    expect(screen.queryByText(name('Client 21'))).toBeNull();
    await fireEvent.press(screen.getByText('Voir plus'));
    expect(await screen.findByText(name('Client 25'))).toBeTruthy();
    expect(screen.queryByText('Voir plus')).toBeNull();
    expect(listAsked()).toEqual(['/clients?page=1&limit=20', '/clients?page=2&limit=20']);
    await view.unmount();
  });

  it('a search sent when asked, encoded — never pasted into the address', async () => {
    const view = await open();
    expect(await screen.findByText(name('Client 01'))).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Nom ou ville'), 'Client 1&page=9');
    expect(listAsked()).toHaveLength(1);
    await fireEvent(screen.getByLabelText('Nom ou ville'), 'submitEditing');
    expect(await screen.findByText('Aucun client ne correspond.')).toBeTruthy();
    expect(listAsked()[1]).toBe('/clients?page=1&limit=20&search=Client+1%26page%3D9');
    expect(clientsQuery('  ', 1)).toBe('page=1&limit=20');
    await view.unmount();
  });

  it('nothing of a client goes past the reading: not the address, the notes, the IBAN — and nothing on the phone', async () => {
    const view = await open();
    expect(await screen.findByText(name('Client 01'))).toBeTruthy();
    const cached = JSON.stringify(queries.getQueryCache().getAll().map((query) => query.state.data ?? null));
    expect(cached).toContain('Client 01');
    expect(cached).not.toMatch(/Habib Thameur|Sfax|Payeur|TN59|org-1|billingAddress|legalName|iban|notes|Hela/);
    expect(await raw()).not.toMatch(/Client 01|Habib Thameur|Hela/);
    await view.unmount();
  });

  it('a client opened: whom to call, read online — never kept', async () => {
    const view = await open(<ClientScreen clientId={idOf(7)} />);
    expect(await screen.findByText(name('Commune de Sfax'))).toBeTruthy();
    expect(screen.getByText(name('Hela Trabelsi'))).toBeTruthy();
    expect(screen.queryByText(/Habib Thameur|Payeur|TN59/)).toBeNull();
    expect(await raw()).not.toMatch(/Hela|Commune de Sfax|98 123/);
    await view.unmount();
  });

  it('a row pressed: that client opened', async () => {
    const view = await open();
    await fireEvent.press(await screen.findByLabelText(name('Client 07')));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/clients/[id]', params: { id: idOf(7) } });
    await view.unmount();
  });

  it('offline: said « online only », nothing from the phone', async () => {
    api.onGet(/\/clients\?/).networkError();
    const view = await open();
    expect(await screen.findByText('Les clients se lisent en ligne seulement.')).toBeTruthy();
    await view.unmount();
  });

  it.each([
    ['the list', () => <ClientsScreen />, name('Client 01')],
    ['a client opened', () => <ClientScreen clientId={idOf(7)} />, name('Hela Trabelsi')],
  ])('client:read taken away with %s on screen: the clients leave the cache at once', async (_, node, shown) => {
    const view = await open(node());
    expect(await screen.findByText(shown)).toBeTruthy();
    api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.WORKSITE_READ]));
    await act(() => queries.invalidateQueries({ queryKey: MY_ACCESS_KEY }));
    await waitFor(() => expect(screen.queryByText(shown)).toBeNull());
    // The screen still watches its key: an empty entry may stay, never what was read.
    expect(queries.getQueriesData({ queryKey: clientsKey(ME.id) }).filter(([, data]) => data !== undefined)).toEqual([]);
    await view.unmount();
  });

  it('without client:read: said, nothing asked', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.WORKSITE_READ]));
    const view = await open();
    expect(await screen.findByText('Vous ne voyez pas les clients.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.history.get.filter((request) => request.url?.includes('/clients'))).toEqual([]);
    await view.unmount();
  });

  it.each(['../me', 'abc', `${idOf(7)}/x`])('a link with « %s » for a client: home, nothing read', async (bad) => {
    searchParams.id = bad;
    const view = await open(<ClientRoute />);
    expect(await screen.findByText('redirect /')).toBeTruthy();
    expect(api.history.get.filter((request) => request.url?.includes('/clients'))).toEqual([]);
    await view.unmount();
  });

  it('the menu tile: open with client:read, not there without', async () => {
    const view = await open(<MenuScreen />);
    await waitFor(() => expect(screen.getByLabelText('Clients')).toBeTruthy());
    await fireEvent.press(screen.getByLabelText('Clients'));
    expect(router.push).toHaveBeenLastCalledWith('/clients');
    await view.unmount();
    api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.WORKSITE_READ, Permission.MATERIAL_READ]));
    const without = await open(<MenuScreen />);
    expect(await screen.findByLabelText('Matières')).toBeTruthy();
    expect(screen.queryByText('Clients')).toBeNull();
    await without.unmount();
  });
});
