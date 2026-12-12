import AsyncStorage from '@react-native-async-storage/async-storage';
import { dt } from '@/test/money';
import { Permission, type IWorksiteCosts } from '@chantia/shared';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import type { ReactElement } from 'react';
import MenuScreen from '@/app/(tabs)/menu';
import SiteCostsRoute from '@/app/site-costs';
import { sessionEnded } from '@/features/session/session-ends';
import { SessionProvider } from '@/features/session/session-provider';
import { MY_ACCESS_KEY } from '@/features/session/use-permission';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { reopen } from '@/shared/offline/device-store';
import { resetMocks, router, searchParams } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { siteCostsKey } from './queries';
import { SiteCostsScreen } from './ui/site-costs-screen';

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
const WS = '00000000-0000-4000-8000-00000000c001';
const WS2 = '00000000-0000-4000-8000-00000000c002';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };
const COSTS = `${BASE}/worksites/${WS}/costs`;

/** In millimes, as the API sends money: 1 234,567 DT of labour — a value with millimes. */
const ANSWER: IWorksiteCosts & { margin: number } = {
  worksiteId: WS,
  laborCost: 1234567,
  expensesCost: 250000,
  equipmentCost: 980500,
  purchasesCost: 77777,
  actualCost: 2542844,
  totalBudget: 3000000,
  variance: 457156,
  unratedDays: 3,
  unpricedAssignments: 1,
  // A field the API might add one day: never past the reading.
  margin: 919191,
};
const AMOUNTS = /(?<!\d)(?:1234567|250000|980500|77777|2542844|3000000|457156|919191)(?!\d)/;
const site = (id: string, name: string) => ({ id, code: name, name, client: null, plannedStartDate: null, plannedEndDate: null, health: 'ok', progress: 0, plannedProgress: 0, delayDays: 0, phases: [], nextSteps: [], memberCount: 1 });
/** worksite:read on both, budget:read on WS only. */
const grant = (budgetOn: string[]) => ({
  accesses: [
    { profileId: 'p1', profileName: 'Chef', permissions: [Permission.WORKSITE_READ, Permission.MATERIAL_READ], allWorksites: false, worksiteIds: [WS, WS2] },
    ...(budgetOn.length ? [{ profileId: 'p2', profileName: 'Conducteur', permissions: [Permission.BUDGET_READ], allWorksites: false, worksiteIds: budgetOn }] : []),
  ],
});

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
  api.onGet(`${BASE}/me/access`).reply(200, grant([WS]));
  api.onGet(`${BASE}/my-worksites`).reply(200, [site(WS, 'RN7 nord'), site(WS2, 'Villa Gammarth')]);
  api.onGet(COSTS).reply(200, ANSWER);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

async function open(node: ReactElement = <SiteCostsScreen worksiteId={WS} />, cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  queries = cache;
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
const asked = () => api.history.get.filter((request) => request.url?.includes('/costs'));
const raw = async () => JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));

describe('what a worksite costs, against its budget — online only', () => {
  describe('back in the app (focus)', () => {
    /** The order the requests left in: the rights, the costs. */
    const sent: string[] = [];
    const track = (answer: () => [number, unknown]) => {
      sent.length = 0;
      api.onGet(`${BASE}/me/access`).reply(async () => {
        sent.push('access');
        await new Promise((done) => setTimeout(done, 100));
        return answer();
      });
      api.onGet(COSTS).reply(() => {
        sent.push('costs');
        return [200, ANSWER];
      });
    };
    afterEach(() => focusManager.setFocused(undefined));

    it('budget:read taken away meanwhile: the rights read, the costs never asked — no 403', async () => {
      const view = await open();
      expect(await screen.findByText(dt('1 234,567 DT'))).toBeTruthy();
      track(() => [200, grant([])]);
      await act(async () => {
        // The costs stale too: without the fix, the focus would read them alongside the rights.
        await queries.invalidateQueries({ queryKey: MY_ACCESS_KEY, refetchType: 'none' });
        await queries.invalidateQueries({ queryKey: siteCostsKey(ME.id, WS), refetchType: 'none' });
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      expect(await screen.findByText('Vous ne voyez pas les coûts de ce chantier.')).toBeTruthy();
      expect(sent).toEqual(['access']);
      await view.unmount();
    });

    it('budget:read still held: the costs read again after the rights answered — never alongside', async () => {
      const view = await open();
      expect(await screen.findByText(dt('1 234,567 DT'))).toBeTruthy();
      track(() => [200, grant([WS])]);
      await act(async () => {
        await queries.invalidateQueries({ queryKey: MY_ACCESS_KEY, refetchType: 'none' });
        await queries.invalidateQueries({ queryKey: siteCostsKey(ME.id, WS), refetchType: 'none' });
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      await waitFor(() => expect(sent).toEqual(['access']));
      await waitFor(() => expect(sent).toEqual(['access', 'costs']));
      // The costs kept on screen meanwhile.
      expect(screen.getByText(dt('1 234,567 DT'))).toBeTruthy();
      await view.unmount();
    });
  });

  it('by source, to the millime: 1 234,567 DT, the total, the budget, the gap, and what is counted 0', async () => {
    const view = await open();
    expect(await screen.findByText(dt('1 234,567 DT'))).toBeTruthy();
    expect(screen.getByText(dt('77,777 DT'))).toBeTruthy();
    // One figure, two sources: what the contracts count is said.
    expect(screen.getByText('Dépenses et sous-traitance')).toBeTruthy();
    expect(screen.getByText('Les contrats comptent au travail constaté, pas aux paiements.')).toBeTruthy();
    expect(screen.getByText(dt('2 542,844 DT'))).toBeTruthy();
    expect(screen.getByText(dt('3 000,000 DT'))).toBeTruthy();
    expect(screen.getByText(dt('457,156 DT'))).toBeTruthy();
    expect(screen.getByText('3 jours pointés sans taux : la main-d’œuvre est sous-estimée.')).toBeTruthy();
    expect(screen.getByText('1 engin affecté sans prix : le matériel est sous-estimé.')).toBeTruthy();
    await view.unmount();
  });

  it('no budget: a dash, never « 0 DT », and no gap', async () => {
    api.onGet(COSTS).reply(200, { ...ANSWER, totalBudget: null, variance: null });
    const view = await open();
    expect(await screen.findByText('—')).toBeTruthy();
    expect(screen.queryByText('Écart')).toBeNull();
    await view.unmount();
  });

  it('nothing kept: not on the phone, not in the cache past the account — and a field added by the API never in it', async () => {
    const view = await open();
    expect(await screen.findByText(dt('1 234,567 DT'))).toBeTruthy();
    expect(JSON.stringify(queries.getQueryData(siteCostsKey(ME.id, WS)))).not.toMatch(/(?<!\d)(?:919191)(?!\d)|margin|worksiteId/);
    expect(await raw()).not.toMatch(AMOUNTS);
    sessionEnded('signed-out', ME.id, () => queries.clear());
    expect(queries.getQueryData(siteCostsKey(ME.id, WS))).toBeUndefined();
    await view.unmount();
  });

  it('screen closed, app left, back: no amount before the new reading', async () => {
    const view = await open();
    expect(await screen.findByText(dt('1 234,567 DT'))).toBeTruthy();
    const cache = queries;
    await view.unmount();
    // The timer that collects it runs at once: no minute in memory.
    await act(() => new Promise((done) => setTimeout(done, 20)));
    expect(cache.getQueryData(siteCostsKey(ME.id, WS))).toBeUndefined();
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    focusManager.setFocused(undefined);
    let answer = () => {};
    const held = new Promise<void>((done) => (answer = done));
    api.onGet(COSTS).reply(async () => {
      await held;
      return [200, { ...ANSWER, laborCost: 7654321 }];
    });
    const again = await open(undefined, cache);
    await waitFor(() => expect(asked()).toHaveLength(2));
    expect(screen.getByText('Calcul des coûts…')).toBeTruthy();
    expect(screen.queryByText(/DT/)).toBeNull();
    await act(async () => answer());
    expect(await screen.findByText(dt('7 654,321 DT'))).toBeTruthy();
    await again.unmount();
  });

  it('budget:read taken away with the screen open: the costs leave the cache at once', async () => {
    const view = await open();
    expect(await screen.findByText(dt('1 234,567 DT'))).toBeTruthy();
    api.onGet(`${BASE}/me/access`).reply(200, grant([]));
    await act(() => queries.invalidateQueries({ queryKey: MY_ACCESS_KEY }));
    expect(await screen.findByText('Vous ne voyez pas les coûts de ce chantier.')).toBeTruthy();
    expect(queries.getQueryData(siteCostsKey(ME.id, WS))).toBeUndefined();
    await view.unmount();
  });

  it('no amount passes into the activity feed or a notification: none asked, none in their cache', async () => {
    const view = await open();
    expect(await screen.findByText(dt('1 234,567 DT'))).toBeTruthy();
    const others = queries
      .getQueryCache()
      .getAll()
      .filter((query) => query.queryKey[0] !== 'site-costs')
      .map((query) => JSON.stringify(query.state.data ?? null));
    expect(others.join()).not.toMatch(AMOUNTS);
    expect(api.history.get.filter((request) => /activity|notification/.test(request.url ?? ''))).toEqual([]);
    expect(api.history.post).toEqual([]);
    await view.unmount();
  });

  it('offline: said « online only », nothing from the phone', async () => {
    api.onGet(COSTS).networkError();
    const view = await open();
    expect(await screen.findByText('Les coûts se lisent en ligne seulement.')).toBeTruthy();
    await view.unmount();
  });

  it('budget:read on another worksite only: this one’s costs not asked — said', async () => {
    const view = await open(<SiteCostsScreen worksiteId={WS2} />);
    expect(await screen.findByText('Vous ne voyez pas les coûts de ce chantier.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked()).toEqual([]);
    await view.unmount();
  });

  it('budget:read here but not worksite:read: not asked either — the route wants both', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, {
      accesses: [
        { profileId: 'p1', profileName: 'Chef', permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: [WS2] },
        { profileId: 'p2', profileName: 'Conducteur', permissions: [Permission.BUDGET_READ], allWorksites: false, worksiteIds: [WS] },
      ],
    });
    const view = await open();
    expect(await screen.findByText('Vous ne voyez pas les coûts de ce chantier.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked()).toEqual([]);
    await view.unmount();
  });

  it.each(['../me', 'RN7', `${WS}/x`])('a link with « %s » for a worksite: home, nothing read', async (bad) => {
    searchParams.worksite = bad;
    const view = await open(<SiteCostsRoute />);
    expect(await screen.findByText('redirect /')).toBeTruthy();
    expect(asked()).toEqual([]);
    await view.unmount();
  });

  it('from the menu: the tile opens; only the worksite with budget:read is offered — straight on it', async () => {
    const view = await open(<MenuScreen />);
    await waitFor(() => expect(screen.getByLabelText('Coûts et paie')).toBeTruthy());
    await fireEvent.press(screen.getByLabelText('Coûts et paie'));
    expect(router.push).toHaveBeenLastCalledWith('/site-costs');
    await view.unmount();
    const picker = await open(<SiteCostsRoute />);
    expect(await screen.findByText(dt('1 234,567 DT'))).toBeTruthy();
    expect(screen.queryByText('\u2068Villa Gammarth\u2069')).toBeNull();
    await picker.unmount();
  });

  it('with every right, no tile of the menu stays « Bientôt » — inviting people, done on the web, is not one of them', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Direction', permissions: [Permission.BUDGET_READ, Permission.CLIENT_READ, Permission.EQUIPMENT_READ, Permission.WORKSITE_READ], allWorksites: true, worksiteIds: [] }] });
    const view = await open(<MenuScreen />);
    expect(await screen.findByLabelText('Coûts et paie')).toBeTruthy();
    expect(screen.queryByText('Bientôt')).toBeNull();
    expect(screen.queryByText('Invitations')).toBeNull();
    await view.unmount();
  });

  it('the tile without budget:read anywhere: not there', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, grant([]));
    const view = await open(<MenuScreen />);
    expect(await screen.findByLabelText('Matières')).toBeTruthy();
    expect(screen.queryByText('Coûts et paie')).toBeNull();
    expect(screen.queryByText('Bientôt')).toBeNull();
    await view.unmount();
  });

  it('the menu with rights that cannot be read: said, with a way to try again — never a menu merely empty', async () => {
    api.onGet(`${BASE}/me/access`).reply(500);
    const view = await open(<MenuScreen />);
    expect(await screen.findByText('Vos droits n’ont pas pu être lus : les rubriques ne sont pas affichées.')).toBeTruthy();
    expect(screen.queryByLabelText('Matières')).toBeNull();
    api.onGet(`${BASE}/me/access`).reply(200, grant([WS]));
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByLabelText('Coûts et paie')).toBeTruthy();
    expect(screen.queryByText(/^Vos droits n’ont pas pu/)).toBeNull();
    await view.unmount();
  });
});
