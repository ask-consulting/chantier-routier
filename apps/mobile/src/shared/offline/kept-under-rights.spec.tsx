import AsyncStorage from '@react-native-async-storage/async-storage';
import { Permission, type IAccessGrant } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { Text } from 'react-native';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { holdAccount, keep, keptNames, reopen } from '@/shared/offline/device-store';
import { goOffline, goOnline } from '@/test/network';
import { purgeByRights, SHELVES } from './kept-under-rights';
import { SessionProvider } from '@/features/session/session-provider';
import { fetchMyAccess, usePermission } from '@/features/session/use-permission';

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
const ALL = [
  Permission.WORKSITE_READ,
  Permission.CLIENT_READ,
  Permission.EQUIPMENT_READ,
  Permission.CONTRACT_READ,
  Permission.EXPENSE_RECORD,
  Permission.PURCHASE_READ,
  Permission.TIMESHEET_READ,
];
/** Each shelf, for one worksite: the attendance day carries its date after the worksite. */
const shelvesOf = (id: string) => [
  `${SHELVES.attendanceDay}${id}.2026-12-10`,
  `${SHELVES.clientContacts}${id}`,
  `${SHELVES.contractFacts}${id}`,
  `${SHELVES.deliveryOrders}${id}`,
  `${SHELVES.expenseWorkers}${id}`,
  `${SHELVES.siteEquipment}${id}`,
];

async function keepAll() {
  for (const name of [...shelvesOf(A), ...shelvesOf(B), 'worksites.list']) {
    await keep(ME.id, name, []);
  }
}
const names = async () => [...(await keptNames(ME.id, ''))].sort();
const without = (...gone: string[]) => [...shelvesOf(A), ...shelvesOf(B), 'worksites.list'].filter((name) => !gone.some((prefix) => name.startsWith(prefix))).sort();

beforeEach(async () => {
  await AsyncStorage.clear();
  reopen(ME.id);
  holdAccount(ME.id);
  goOnline();
  await keepAll();
});

describe('what is kept under a right goes with the right — as the API asks it', () => {
  it('all still covered: nothing goes', async () => {
    await purgeByRights(ME.id, grant(ALL));
    expect(await names()).toEqual(without());
  });

  it.each([
    ['client:read', Permission.CLIENT_READ, SHELVES.clientContacts],
    ['equipment:read', Permission.EQUIPMENT_READ, SHELVES.siteEquipment],
    ['contract:read', Permission.CONTRACT_READ, SHELVES.contractFacts],
    ['expense:record', Permission.EXPENSE_RECORD, SHELVES.expenseWorkers],
    ['purchase:read', Permission.PURCHASE_READ, SHELVES.deliveryOrders],
    ['timesheet:read', Permission.TIMESHEET_READ, SHELVES.attendanceDay],
  ])('%s gone: its shelf goes on every worksite, the others stay', async (_what, permission, prefix) => {
    await purgeByRights(ME.id, grant(ALL.filter((one) => one !== permission)));
    expect(await names()).toEqual(without(prefix));
  });

  it('worksite:read gone: every shelf of every worksite goes, the rest stays', async () => {
    await purgeByRights(ME.id, grant(ALL.filter((one) => one !== Permission.WORKSITE_READ)));
    expect(await names()).toEqual(['worksites.list']);
  });

  it('one worksite left: what was kept for the other goes, its own stays', async () => {
    await purgeByRights(ME.id, grant(ALL, [A]));
    expect(await names()).toEqual([...shelvesOf(A), 'worksites.list'].sort());
  });

  it('a right held on the other worksite only: this one’s shelf goes', async () => {
    const split = {
      accesses: [
        { profileId: 'p1', profileName: 'Lecture', permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: [A, B] },
        { profileId: 'p2', profileName: 'Pointage', permissions: [Permission.TIMESHEET_READ], allWorksites: false, worksiteIds: [B] },
      ],
    } as unknown as IAccessGrant;
    await purgeByRights(ME.id, split);
    expect(await names()).toContain(`${SHELVES.attendanceDay}${B}.2026-12-10`);
    expect(await names()).not.toContain(`${SHELVES.attendanceDay}${A}.2026-12-10`);
  });

  it('another account’s shelves: never touched', async () => {
    await keep('u2', `${SHELVES.clientContacts}${A}`, []);
    await purgeByRights(ME.id, grant([]));
    expect(await keptNames('u2', '')).toEqual([`${SHELVES.clientContacts}${A}`]);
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

  it('worksite:read alone: every shelf under another right goes', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.WORKSITE_READ]));
    const view = await mount();
    expect(await screen.findByText('reads')).toBeTruthy();
    await waitFor(async () => expect(await names()).toEqual(['access', 'worksites.list']));
    await view.unmount();
  });

  it('another account held by the time the rights answer: nothing kept, nothing purged under this one', async () => {
    api.onGet(`${BASE}/me/access`).reply(() => {
      // Switched while the request was out.
      holdAccount('u2');
      return [200, grant([])];
    });
    await fetchMyAccess(ME.id);
    expect(await names()).toEqual(without());
    expect(await keptNames(ME.id, 'access')).toEqual([]);
  });

  it('the same account held: kept, and purged', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, grant([]));
    await fetchMyAccess(ME.id);
    expect(await names()).toEqual(['access', 'worksites.list']);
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
