import AsyncStorage from '@react-native-async-storage/async-storage';
import { Permission, type IEquipmentAssignment, type IMyWorksite } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import type { ReactElement } from 'react';
import MenuScreen from '@/app/(tabs)/menu';
import SiteEquipmentRoute from '@/app/site-equipment';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { forgetAccount, keep, reopen } from '@/shared/offline/device-store';
import { keptRaw } from '@/test/kept-raw';
import { dayOf } from '@/shared/lib/site-day';
import { resetMocks, router, searchParams } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { isSiteMachine } from './model';
import { keepMachines, readMachines } from './storage';
import { SiteEquipmentScreen } from './ui/site-equipment-screen';

// The route's redirect, seen as a text: the shared setup has no Redirect.
jest.mock('expo-router', () => {
  const mocks = jest.requireActual<typeof import('@/test/mocks')>('@/test/mocks');
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { router: mocks.router, Link: 'Link', useLocalSearchParams: () => mocks.searchParams, Redirect: ({ href }: { href: string }) => <Text>{`redirect ${href}`}</Text> };
});
let mockLogReady = false;
jest.mock('@/features/equipment-day/ready', () => ({
  get EQUIPMENT_DAY_READY() {
    return mockLogReady;
  },
}));
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const WS = '00000000-0000-4000-8000-00000000a001';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };
const LIST = `${BASE}/equipment-assignments`;
const worksite: IMyWorksite = { id: WS, code: 'RN7', name: 'RN7 nord', client: null, plannedStartDate: null, plannedEndDate: null, health: 'ok', progress: 0, plannedProgress: 0, delayDays: 0, phases: [], nextSteps: [], memberCount: 2 };

/** As the API answers under budget:read: the cost, the pricing, the notes — none may reach the phone. */
const assignment = (id: string, designation: string, startDate: string, endDate: string): IEquipmentAssignment => ({
  id,
  organizationId: 'org-1',
  equipmentId: `eq-${id}`,
  worksiteId: WS,
  startDate,
  endDate,
  days: 3,
  notes: 'Loué chez Sotumat, 850 DT par jour',
  equipment: { id: `eq-${id}`, designation, typeId: 't1', fleetNumber: `P-${id}` },
  worksite: { id: WS, code: 'RN7', name: 'RN7 nord' },
  cost: 98765,
  pricing: { mode: 'rental', dailyRate: 4321 } as unknown as IEquipmentAssignment['pricing'],
});
const ITEMS = [
  assignment('1', 'Niveleuse CAT 140', dayOf(new Date(), 2), dayOf(new Date(), -3)),
  assignment('2', 'Compacteur Bomag', dayOf(new Date(), -2), dayOf(new Date(), -9)),
  assignment('3', 'Pelle Volvo', dayOf(new Date(), 12), dayOf(new Date(), 10)),
  // Gone more than a month ago: left out.
  assignment('4', 'Camion Renault', dayOf(new Date(), 60), dayOf(new Date(), 50)),
];
const grant = (permissions: Permission[]) => ({ accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: [WS] }] });
const CHEF = [Permission.WORKSITE_READ, Permission.EQUIPMENT_READ, Permission.EQUIPMENT_LOG, Permission.BUDGET_READ];

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  mockLogReady = false;
  await AsyncStorage.clear();
  reopen(ME.id);
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/me/access`).reply(200, grant(CHEF));
  api.onGet(`${BASE}/my-worksites`).reply(200, [worksite]);
  api.onGet(LIST).reply(200, { items: ITEMS, total: ITEMS.length, page: 1, limit: 100 });
});
afterEach(() => {
  api.restore();
  renewals.restore();
  jest.restoreAllMocks();
});

async function open(node: ReactElement = <SiteEquipmentScreen worksiteId={WS} />) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <I18nProvider accountLocale="fr" known>
          {node}
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const asked = () => api.history.get.filter((request) => request.url?.includes('/equipment-assignments'));
const raw = async () => JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));

describe('the machines on the worksite (docs/02 §3.9), read only', () => {
  it('there now, to come, gone this month — what and when; the ones gone long ago left out', async () => {
    const view = await open();
    expect(await screen.findByText('Niveleuse CAT 140')).toBeTruthy();
    expect(screen.getByText('Sur le chantier')).toBeTruthy();
    expect(screen.getByText('À venir')).toBeTruthy();
    expect(screen.getByText('Partis depuis moins d’un mois')).toBeTruthy();
    expect(screen.getByText('N° de parc \u2068P-1\u2069')).toBeTruthy();
    expect(screen.getByText('Compacteur Bomag')).toBeTruthy();
    expect(screen.getByText('Pelle Volvo')).toBeTruthy();
    expect(screen.queryByText('Camion Renault')).toBeNull();
    expect(asked()[0]?.params).toMatchObject({ worksiteId: WS, limit: 100 });
    await view.unmount();
  });

  it('never an amount: under budget:read the API sends cost, pricing and notes — none is shown, none is kept', async () => {
    // A clock whose `savedAt` holds « 850 »: the amount is matched as a whole number, never inside one.
    jest.spyOn(Date, 'now').mockReturnValue(1796998628503);
    const view = await open();
    expect(await screen.findByText('Niveleuse CAT 140')).toBeTruthy();
    expect(screen.queryByText(/98765|4321|Sotumat|DT/)).toBeNull();
    const kept = await raw();
    expect(kept).toContain('Niveleuse CAT 140');
    // Whole numbers only: a `savedAt` like 1796998628503 holds « 850 » and is no amount.
    expect(kept).not.toMatch(/(?<!\d)(?:98765|4321|850)(?!\d)|Sotumat|cost|pricing|notes|dailyRate|org-1/);
    await view.unmount();
  });

  it('offline: the list last read, said so — and gone with the account', async () => {
    const first = await open();
    expect(await screen.findByText('Niveleuse CAT 140')).toBeTruthy();
    await first.unmount();
    api.onGet(LIST).networkError();
    const offline = await open();
    expect(await screen.findByText(/^Hors réseau : engins lus/)).toBeTruthy();
    expect(screen.getByText('Niveleuse CAT 140')).toBeTruthy();
    await offline.unmount();
    await forgetAccount(ME.id);
    expect(await raw()).not.toContain('Niveleuse');
  });

  it('every page read: more than a hundred on the worksite', async () => {
    api.onGet(LIST).reply((config) => {
      const page = (config.params as { page: number }).page;
      return [200, { items: page === 1 ? ITEMS.slice(0, 2) : ITEMS.slice(2), total: 150, page, limit: 100 }];
    });
    const view = await open();
    expect(await screen.findByText('Pelle Volvo')).toBeTruthy();
    expect(asked().map((request) => (request.params as { page: number }).page)).toEqual([1, 2]);
    await view.unmount();
  });

  it('more than five pages: the list read is said to be cut', async () => {
    api.onGet(LIST).reply((config) => [200, { items: [ITEMS[(config.params as { page: number }).page - 1] ?? ITEMS[0]!].map((one) => ({ ...one, id: `${one.id}-${(config.params as { page: number }).page}` })), total: 501, page: 1, limit: 100 }]);
    const view = await open();
    expect(await screen.findByText('Liste coupée : seules les 500 premières affectations sont lues. Le reste est sur le web.')).toBeTruthy();
    expect(asked()).toHaveLength(5);
    await view.unmount();
  });

  it('five pages exactly: not cut', async () => {
    api.onGet(LIST).reply((config) => [200, { items: [{ ...ITEMS[0]!, id: `p${(config.params as { page: number }).page}` }], total: 500, page: 1, limit: 100 }]);
    const view = await open();
    await waitFor(() => expect(asked()).toHaveLength(5));
    expect(await screen.findAllByText('Niveleuse CAT 140')).toBeTruthy();
    expect(screen.queryByText(/^Liste coupée/)).toBeNull();
    await view.unmount();
  });

  it.each(['../me', 'RN7', `${WS}/x`])('a link with « %s » for a worksite: home, nothing read nor kept', async (bad) => {
    searchParams.worksite = bad;
    const view = await open(<SiteEquipmentRoute />);
    expect(await screen.findByText('redirect /')).toBeTruthy();
    expect(asked()).toEqual([]);
    await keepMachines(ME.id, bad, { machines: [], cut: false });
    expect(await raw()).not.toContain('site-equipment');
    // Kept under that name some other way: still never read back.
    await expect(keep(ME.id, `site-equipment.${bad}`, { machines: [], cut: false })).rejects.toThrow('no purge knows of');
    await keptRaw(ME.id, `site-equipment.${bad}`, { machines: [], cut: false });
    expect(await readMachines(ME.id, bad)).toBeNull();
    await view.unmount();
  });

  it.each([
    ['without equipment:read', [Permission.WORKSITE_READ]],
    ['without worksite:read on the worksite', [Permission.EQUIPMENT_READ]],
  ])('%s: said, and nothing asked of the API', async (_what, permissions) => {
    api.onGet(`${BASE}/me/access`).reply(200, grant(permissions as Permission[]));
    const view = await open();
    expect(await screen.findByText('Vous ne voyez pas les engins de ce chantier.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked()).toEqual([]);
    await view.unmount();
  });

  it('the day’s log: offered once its flag is open, with equipment:log', async () => {
    const closed = await open();
    expect(await screen.findByText('Niveleuse CAT 140')).toBeTruthy();
    expect(screen.queryByText('Engins du jour')).toBeNull();
    await closed.unmount();
    mockLogReady = true;
    const view = await open();
    await fireEvent.press(await screen.findByText('Engins du jour'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/equipment-day', params: { worksite: WS } });
    await view.unmount();
  });

  it('the menu tile: open with the fleet’s right, not there without', async () => {
    const view = await open(<MenuScreen />);
    await waitFor(() => expect(screen.getByLabelText('Parc matériel')).toBeTruthy());
    await fireEvent.press(screen.getByLabelText('Parc matériel'));
    expect(router.push).toHaveBeenLastCalledWith('/site-equipment');
    await view.unmount();
    api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.WORKSITE_READ, Permission.MATERIAL_READ]));
    const without = await open(<MenuScreen />);
    expect(await screen.findByLabelText('Matières')).toBeTruthy();
    expect(screen.queryByText('Parc matériel')).toBeNull();
    await without.unmount();
  });
});

describe('a machine read back from the phone', () => {
  const machine = { id: '1', equipmentId: 'eq-1', designation: 'Niveleuse', fleetNumber: null, startDate: '2026-12-01', endDate: '2026-12-20' };
  it('as the app writes it: shown', () => expect(isSiteMachine(machine)).toBe(true));
  it.each([
    ['an amount slipped in', { ...machine, cost: 1 }],
    ['notes', { ...machine, notes: 'x' }],
    ['a day not a day', { ...machine, endDate: '20/12/2026' }],
    ['a field missing', { id: '1', equipmentId: 'eq-1', designation: 'Niveleuse', fleetNumber: null, startDate: '2026-12-01' }],
  ])('%s: not shown', (_what, value) => expect(isSiteMachine(value)).toBe(false));
});
