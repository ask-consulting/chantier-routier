import AsyncStorage from '@react-native-async-storage/async-storage';
import { Permission, type IAccessGrant } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { Text } from 'react-native';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { keep, keptNames, reopen } from '@/shared/offline/device-store';
import { goOffline, goOnline } from '@/test/network';
import { purgeByRights } from './purge-by-rights';
import { SessionProvider } from './session-provider';
import { usePermission } from './use-permission';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const A = '00000000-0000-4000-8000-00000000a001';
const B = '00000000-0000-4000-8000-00000000a002';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };
const grant = (permissions: Permission[], worksiteIds = [A, B]): IAccessGrant =>
  ({ accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds }] }) as unknown as IAccessGrant;
const ALL = [Permission.WORKSITE_READ, Permission.CLIENT_READ, Permission.EQUIPMENT_READ];

async function keepAll() {
  for (const id of [A, B]) {
    await keep(ME.id, `client-contacts.${id}`, { clientName: 'C', contacts: [] });
    await keep(ME.id, `site-equipment.${id}`, { machines: [], cut: false });
  }
  await keep(ME.id, 'worksites.list', []);
}
const names = async () => [...(await keptNames(ME.id, ''))].sort();

beforeEach(async () => {
  await AsyncStorage.clear();
  reopen(ME.id);
  goOnline();
  await keepAll();
});

describe('what is kept under a right goes with the right', () => {
  it('all still covered: nothing goes', async () => {
    await purgeByRights(ME.id, grant(ALL));
    expect(await names()).toEqual([`client-contacts.${A}`, `client-contacts.${B}`, `site-equipment.${A}`, `site-equipment.${B}`, 'worksites.list']);
  });

  it('client:read gone: every worksite’s contacts go, the machines stay', async () => {
    await purgeByRights(ME.id, grant([Permission.WORKSITE_READ, Permission.EQUIPMENT_READ]));
    expect(await names()).toEqual([`site-equipment.${A}`, `site-equipment.${B}`, 'worksites.list']);
  });

  it('equipment:read gone: every worksite’s machines go, the contacts stay', async () => {
    await purgeByRights(ME.id, grant([Permission.WORKSITE_READ, Permission.CLIENT_READ]));
    expect(await names()).toEqual([`client-contacts.${A}`, `client-contacts.${B}`, 'worksites.list']);
  });

  it('one worksite left: what was kept for it goes, the other one’s stays', async () => {
    await purgeByRights(ME.id, grant(ALL, [A]));
    expect(await names()).toEqual([`client-contacts.${A}`, `site-equipment.${A}`, 'worksites.list']);
  });

  it('another account’s shelves: never touched', async () => {
    await keep('u2', `client-contacts.${A}`, { clientName: 'C', contacts: [] });
    await purgeByRights(ME.id, grant([]));
    expect(await keptNames('u2', '')).toEqual([`client-contacts.${A}`]);
  });
});

describe('on reading the rights from the API — with no screen of theirs open', () => {
  let api: MockAdapter;
  let renewals: MockAdapter;
  beforeEach(() => {
    api = new MockAdapter(apiClient);
    renewals = new MockAdapter(sessionClient);
    mockStore.clear();
    mockStore.set('chantia.session.refresh', 'refresh-0');
    renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
    api.onGet(`${BASE}/auth/me`).reply(200, ME);
  });
  afterEach(() => {
    api.restore();
    renewals.restore();
  });

  function Probe() {
    return <Text>{usePermission(Permission.WORKSITE_READ, A) ? 'reads' : 'not yet'}</Text>;
  }
  const mount = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SessionProvider>
          <Probe />
        </SessionProvider>
      </QueryClientProvider>,
    );

  it('client:read and equipment:read gone: both shelves go', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.WORKSITE_READ]));
    const view = await mount();
    expect(await screen.findByText('reads')).toBeTruthy();
    await waitFor(async () => expect(await names()).toEqual(['access', 'worksites.list']));
    await view.unmount();
  });

  it('offline, the rights read from the phone: nothing goes', async () => {
    await keep(ME.id, 'access', grant([Permission.WORKSITE_READ]));
    goOffline();
    api.onGet(`${BASE}/me/access`).networkError();
    const view = await mount();
    expect(await screen.findByText('reads')).toBeTruthy();
    expect(await names()).toContain(`client-contacts.${A}`);
    await view.unmount();
  });
});
