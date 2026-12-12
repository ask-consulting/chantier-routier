import AsyncStorage from '@react-native-async-storage/async-storage';
import { MaterialUnit, Permission, PlanNodeLevel, type ITaskMaterial, type IWorksitePlan } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import type { ReactElement } from 'react';
import MenuScreen from '@/app/(tabs)/menu';
import SiteMaterialsRoute from '@/app/site-materials';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { forgetAccount, reopen } from '@/shared/offline/device-store';
import { resetMocks, router, searchParams } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { isPlannedMaterial } from './model';
import { siteMaterialsKey } from './queries';
import { keepMaterials } from './storage';
import { SiteMaterialsScreen } from './ui/site-materials-screen';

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
const WS = '00000000-0000-4000-8000-00000000a001';
const T1 = '00000000-0000-4000-8000-0000000000e1';
const T2 = '00000000-0000-4000-8000-0000000000e2';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };
const LIST = `${BASE}/worksites/${WS}/task-materials`;

/** As the API answers under budget:read: a unit price and a planned cost — neither may reach the cache nor the phone. */
const LINES: ITaskMaterial[] = [
  { id: 'm1', taskId: T1, materialId: 'c1', labels: { fr: 'Enrobé 0/10', ar: 'زفت 0/10' }, label: null, unit: MaterialUnit.TONNE, quantity: 120, unitPrice: 98765, plannedCost: 11851800 },
  { id: 'm2', taskId: T1, materialId: 'o1', labels: {}, label: 'Émulsion maison', unit: MaterialUnit.LITRE, quantity: 400, unitPrice: 4321, plannedCost: 1728400 },
  { id: 'm3', taskId: T2, materialId: 'c2', labels: { fr: 'Ciment' }, label: null, unit: MaterialUnit.BAG, quantity: 6, unitPrice: 777, plannedCost: 4662 },
];
const PLAN: IWorksitePlan = {
  tasks: [
    { id: 'chaussee', level: PlanNodeLevel.PHASE, label: 'Chaussée', isControl: false, plannedStart: null, plannedEnd: null, progress: 0, children: [{ id: T1, level: PlanNodeLevel.TASK, label: 'Enrobés', isControl: false, plannedStart: null, plannedEnd: null, progress: 0, children: [] }] },
  ],
} as IWorksitePlan;
const grant = (permissions: Permission[]) => ({ accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: [WS] }] });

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
  api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.WORKSITE_READ, Permission.MATERIAL_READ, Permission.BUDGET_READ]));
  api.onGet(`${BASE}/my-worksites`).reply(200, [{ id: WS, code: 'RN7', name: 'RN7 nord', client: null, plannedStartDate: null, plannedEndDate: null, health: 'ok', progress: 0, plannedProgress: 0, delayDays: 0, phases: [], nextSteps: [], memberCount: 1 }]);
  api.onGet(LIST).reply(200, LINES);
  api.onGet(`${BASE}/worksites/${WS}/plan`).reply(200, PLAN);
});
afterEach(() => {
  api.restore();
  renewals.restore();
  jest.restoreAllMocks();
});

async function open(node: ReactElement = <SiteMaterialsScreen worksiteId={WS} />) {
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
const asked = () => api.history.get.filter((request) => request.url?.includes('/task-materials'));
const raw = async () => JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));
// Whole numbers only: a `savedAt` may hold « 777 » or « 4321 » and be no price.
const PRICES = /(?<!\d)(?:98765|11851800|4321|1728400|777|4662)(?!\d)|unitPrice|plannedCost/;

describe('the worksite’s planned materials, read only', () => {
  it('by task, named from the planning — each material with its quantity and unit', async () => {
    const view = await open();
    expect(await screen.findByText('\u2068Chaussée › Enrobés\u2069')).toBeTruthy();
    expect(screen.getByText('\u2068Enrobé 0/10\u2069 : \u2066120 t\u2069')).toBeTruthy();
    expect(screen.getByText('\u2068Émulsion maison\u2069 : \u2066400 L\u2069')).toBeTruthy();
    // A task the planning read does not hold: said, never its id.
    expect(screen.getByText('Tâche hors du planning lu')).toBeTruthy();
    expect(screen.getByText('\u2068Ciment\u2069 : \u20666 sacs\u2069')).toBeTruthy();
    expect(screen.queryByText(new RegExp(T2))).toBeNull();
    await view.unmount();
  });

  it('never a price: under budget:read the API sends them — not in the query’s cache, not on the phone, not on the screen', async () => {
    // A clock whose `savedAt` holds « 4321 »: a price is matched as a whole number, never inside one.
    jest.spyOn(Date, 'now').mockReturnValue(1796994321000);
    const view = await open();
    expect(await screen.findByText('\u2068Ciment\u2069 : \u20666 sacs\u2069')).toBeTruthy();
    expect(JSON.stringify(queries.getQueryData(siteMaterialsKey(ME.id, WS)))).not.toMatch(PRICES);
    expect(JSON.stringify(queries.getQueryData(siteMaterialsKey(ME.id, WS)))).toContain('Émulsion maison');
    expect(await raw()).not.toMatch(PRICES);
    expect(await raw()).toContain('Émulsion maison');
    expect(screen.queryByText(/98|DT/)).toBeNull();
    await view.unmount();
  });

  it('offline: the list last read, said so — gone with the account', async () => {
    const first = await open();
    expect(await screen.findByText('\u2068Ciment\u2069 : \u20666 sacs\u2069')).toBeTruthy();
    await first.unmount();
    api.onGet(LIST).networkError();
    const offline = await open();
    expect(await screen.findByText(/^Hors réseau : matériaux lus/)).toBeTruthy();
    expect(screen.getByText('\u2068Ciment\u2069 : \u20666 sacs\u2069')).toBeTruthy();
    await offline.unmount();
    await forgetAccount(ME.id);
    expect(await raw()).not.toContain('Ciment');
  });

  it('without worksite:read on the worksite: said, nothing asked', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.MATERIAL_READ, Permission.BUDGET_READ]));
    const view = await open();
    expect(await screen.findByText('Vous ne voyez pas les matériaux de ce chantier.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked()).toEqual([]);
    await view.unmount();
  });

  it.each(['../me', 'RN7', `${WS}/x`])('a link with « %s » for a worksite: home, nothing read', async (bad) => {
    searchParams.worksite = bad;
    const view = await open(<SiteMaterialsRoute />);
    expect(await screen.findByText('redirect /')).toBeTruthy();
    expect(asked()).toEqual([]);
    await view.unmount();
  });

  it('the menu tile: open with a worksite to read, straight on it when it is the only one', async () => {
    const view = await open(<MenuScreen />);
    await waitFor(() => expect(screen.getByLabelText('Matières')).toBeTruthy());
    await fireEvent.press(screen.getByLabelText('Matières'));
    expect(router.push).toHaveBeenLastCalledWith('/site-materials');
    await view.unmount();
    const picker = await open(<SiteMaterialsRoute />);
    expect(await screen.findByText('\u2068Ciment\u2069 : \u20666 sacs\u2069')).toBeTruthy();
    await picker.unmount();
  });

  it('the menu tile without material:read: not there', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Bureau', permissions: [Permission.CLIENT_READ, Permission.WORKSITE_READ], allWorksites: true, worksiteIds: [] }] });
    const view = await open(<MenuScreen />);
    expect(await screen.findByLabelText('Clients')).toBeTruthy();
    expect(screen.queryByText('Matières')).toBeNull();
    await view.unmount();
  });
});

describe('an outside account: worksite:read, never material:read', () => {
  // The engineer's rights, the widest an outside account holds.
  const OUTSIDE = grant([Permission.WORKSITE_READ, Permission.MEASUREMENT_READ, Permission.MEASUREMENT_SIGN]);
  beforeEach(() => api.onGet(`${BASE}/me/access`).reply(200, OUTSIDE));

  it('a link straight to the worksite: said, nothing asked', async () => {
    searchParams.worksite = WS;
    const view = await open(<SiteMaterialsRoute />);
    expect(await screen.findByText('Vous ne voyez pas les matériaux de ce chantier.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked()).toEqual([]);
    await view.unmount();
  });

  it('a link without a worksite: none to choose, nothing asked', async () => {
    const view = await open(<SiteMaterialsRoute />);
    expect(await screen.findByText('Aucun chantier à afficher.')).toBeTruthy();
    expect(asked()).toEqual([]);
    await view.unmount();
  });

  it('no tile in the menu', async () => {
    const view = await open(<MenuScreen />);
    await waitFor(() => expect(api.history.get.some((request) => request.url === '/me/access')).toBe(true));
    await waitFor(async () => expect(await raw()).toContain('measurement:sign'));
    expect(screen.queryByLabelText('Matières')).toBeNull();
    await view.unmount();
  });

  it('what the phone kept of them before goes at the next reading of the rights', async () => {
    await keepMaterials(ME.id, WS, [{ id: 'm3', taskId: T2, materialId: 'c2', labels: { fr: 'Ciment' }, label: null, unit: MaterialUnit.BAG, quantity: 6 }]);
    expect(await raw()).toContain('Ciment');
    const view = await open();
    await waitFor(async () => expect(await raw()).not.toContain('Ciment'));
    await view.unmount();
  });
});

describe('a planned material read back from the phone', () => {
  const line = { id: 'm1', taskId: T1, materialId: 'c1', labels: { fr: 'Enrobé' }, label: null, unit: 't', quantity: 120 };
  it('as the app writes it: shown', () => expect(isPlannedMaterial(line)).toBe(true));
  it.each([
    ['a price slipped in', { ...line, unitPrice: 1 }],
    ['a cost slipped in', { ...line, plannedCost: 1 }],
    ['a quantity not a number', { ...line, quantity: '120' }],
    ['a unit not one', { ...line, unit: 'barrel' }],
    ['a label not a text', { ...line, labels: { fr: 1 } }],
  ])('%s: not shown', (_what, value) => expect(isPlannedMaterial(value)).toBe(false));
});
