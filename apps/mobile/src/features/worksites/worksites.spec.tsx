import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { I18nManager } from 'react-native';
import { Permission, type IMyWorksite, type IWorksiteCosts } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { SessionProvider } from '@/features/session/session-provider';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { keep } from '@/shared/offline/device-store';
import { resetMocks, router } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { clockOf, currentPhaseIndex, filterWorksites, sortByRisk } from './model/worksites';
import { isKeptWorksite } from './storage';
import { WorksiteScreen } from './ui/worksite-screen';
import { WorksitesScreen } from './ui/worksites-screen';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };

const worksite = (id: string, over: Partial<IMyWorksite> = {}): IMyWorksite => ({
  id,
  code: id.toUpperCase(),
  name: `Chantier ${id}`,
  client: 'Ministère',
  plannedStartDate: '2026-10-01',
  plannedEndDate: '2027-03-31',
  health: 'ok',
  progress: 40,
  plannedProgress: 45,
  delayDays: 0,
  phases: [
    { label: 'Terrassement', plannedStart: '2026-10-01', plannedEnd: '2026-11-15', progress: 100 },
    { label: 'Couche de base', plannedStart: '2026-11-16', plannedEnd: '2027-01-15', progress: 30 },
  ],
  nextSteps: [{ label: 'Réception des bordures', plannedStart: '2026-12-12', isControl: true }],
  memberCount: 6,
  ...over,
});
const RN7 = worksite('rn7', { name: 'RN7 nord', health: 'late', delayDays: 3, progress: 40 });
const VILLA = worksite('villa', { name: 'Villa Gammarth', client: 'Particulier' });
const COSTS: IWorksiteCosts = {
  worksiteId: 'rn7',
  laborCost: 1_200_000,
  expensesCost: 300_000,
  equipmentCost: 500_000,
  purchasesCost: 0,
  actualCost: 2_000_000,
  totalBudget: 10_000_000,
  variance: 8_000_000,
  unratedDays: 2,
  unpricedAssignments: 0,
};

const grant = (permissions: Permission[]) => ({
  accesses: [{ profileId: 'p1', profileName: 'Profil', permissions, allWorksites: false, worksiteIds: ['rn7', 'villa'] }],
});
const FOREMAN = [Permission.WORKSITE_READ, Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD];
const MANAGER = [...FOREMAN, Permission.BUDGET_READ];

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
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

async function open(ui: React.ReactElement, permissions: Permission[] = FOREMAN, locale: string | null = null) {
  api.onGet(`${BASE}/me/access`).reply(200, grant(permissions));
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          {ui}
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  return queries;
}

const gets = (url: string) => api.history.get.filter((call) => call.url === url);
/** Everything the phone keeps, as one text. */
const keptText = async () => JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));

describe('the worksites, on the API', () => {
  it('lists the person’s worksites, the late ones first, with no banner of made-up data', async () => {
    api.onGet(`${BASE}/my-worksites`).reply(200, [VILLA, RN7]);
    await open(<WorksitesScreen />);

    expect(await screen.findByText('RN7 nord')).toBeTruthy();
    expect(screen.queryByTestId('preview-banner')).toBeNull();
    const names = screen.getAllByText(/^(RN7 nord|Villa Gammarth)$/).map((node) => node.props.children);
    expect(names).toEqual(['RN7 nord', 'Villa Gammarth']);
    expect(screen.getByText('En retard')).toBeTruthy();
    expect(screen.getAllByText('Phase 2 sur 2 · Couche de base')).toHaveLength(2);
    expect(screen.getAllByLabelText('6 personnes')).toHaveLength(2);

    await fireEvent.press(screen.getByText('En retard · 1'));
    expect(screen.queryByText('Villa Gammarth')).toBeNull();
    await fireEvent.press(screen.getByText('Tous · 2'));
    await fireEvent.changeText(screen.getByLabelText('Rechercher un chantier'), 'particulier');
    expect(screen.queryByText('RN7 nord')).toBeNull();
    expect(screen.getByText('Villa Gammarth')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Ouvrir Villa Gammarth'));
    expect(router.push).toHaveBeenCalledWith('/worksites/villa');
  });

  it('says so when the person is on no worksite', async () => {
    api.onGet(`${BASE}/my-worksites`).reply(200, []);
    await open(<WorksitesScreen />);
    expect(await screen.findByText('Vous n’êtes sur aucun chantier en cours.')).toBeTruthy();
  });

  it('shows what was kept, with when, once the network is gone — and nothing for another account', async () => {
    api.onGet(`${BASE}/my-worksites`).replyOnce(200, [RN7]);
    const queries = await open(<WorksitesScreen />);
    await screen.findByText('RN7 nord');

    goOffline();
    api.onGet(`${BASE}/my-worksites`).networkError();
    await act(async () => {
      await queries.refetchQueries();
    });
    expect(await screen.findByText(/^Hors réseau : lu à \d\d:\d\d\.$/)).toBeTruthy();
    expect(screen.getByText('RN7 nord')).toBeTruthy();
    // Kept under the account's own key only.
    expect((await AsyncStorage.getAllKeys()).filter((key) => key.includes('worksites'))).toEqual(['chantia.device.u1.worksites.list']);
  });

  it('says no network, and reads again on demand, when nothing was kept', async () => {
    goOffline();
    api.onGet(`${BASE}/my-worksites`).networkError();
    await open(<WorksitesScreen />);
    expect(await screen.findByText('Pas de réseau, et rien de lu sur ce téléphone.')).toBeTruthy();

    goOnline();
    api.onGet(`${BASE}/my-worksites`).reply(200, [RN7]);
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText('RN7 nord')).toBeTruthy();
  });

  it('does not show a copy kept on the phone that is not the shape this app writes', async () => {
    await keep('u1', 'worksites.list', [RN7, { ...VILLA, health: 'unknown' }, { id: 'x' }]);
    goOffline();
    api.onGet(`${BASE}/my-worksites`).networkError();
    await open(<WorksitesScreen />);
    expect(await screen.findByText('RN7 nord')).toBeTruthy();
    expect(screen.queryByText('Villa Gammarth')).toBeNull();
    expect(isKeptWorksite(null)).toBe(false);
    expect(isKeptWorksite({ ...RN7, phases: [{ label: 1 }] })).toBe(false);
  });

  it('speaks Arabic, plurals included', async () => {
    // Already laid out right to left, as after the reload that follows the choice of Arabic.
    const rtl = jest.replaceProperty(I18nManager, 'isRTL', true);
    api.onGet(`${BASE}/my-worksites`).reply(200, [RN7]);
    await open(<WorksitesScreen />, FOREMAN, 'ar');
    expect(await screen.findByText('متأخر')).toBeTruthy();
    expect(screen.getByLabelText('6 أشخاص')).toBeTruthy();
    rtl.restore();
  });
});

describe('a worksite, on the API', () => {
  const ONE = `/my-worksites/rn7`;
  const COSTS_URL = `/worksites/rn7/costs`;

  it('shows its figures, phases and next steps, and no costs without budget:read — not even asked', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    api.onGet(`${BASE}${COSTS_URL}`).reply(200, COSTS);
    await open(<WorksiteScreen id="rn7" />);

    expect(await screen.findByText('RN7 nord')).toBeTruthy();
    expect(screen.getByText('3 jours')).toBeTruthy();
    expect(screen.getByText('Prévu : 45 %')).toBeTruthy();
    expect(screen.getByText('personnes affectées')).toBeTruthy();
    expect(screen.getByText('Du 2026-10-01 au 2027-03-31')).toBeTruthy();
    expect(screen.getByText('Couche de base')).toBeTruthy();
    expect(screen.getAllByRole('tab').map((tab) => tab.props.accessibilityState.selected)).toEqual([true, false]);
    expect(screen.queryByText('Coûts')).toBeNull();

    // The next step names the delay's tile, then is listed under « À venir ».
    expect(screen.getAllByText('Réception des bordures')).toHaveLength(1);
    await fireEvent.press(screen.getByText('À venir'));
    expect(screen.getAllByText('Réception des bordures')).toHaveLength(2);
    expect(screen.getByText('Contrôle')).toBeTruthy();
    expect(gets(COSTS_URL)).toEqual([]);
  });

  it('shows the costs to whoever reads budgets there — online, and never on the phone', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    api.onGet(`${BASE}${COSTS_URL}`).reply(200, COSTS);
    await open(<WorksiteScreen id="rn7" />, MANAGER);
    await screen.findByText('RN7 nord');

    await fireEvent.press(await screen.findByText('Coûts'));
    // Millimes: 2 000 000 is 2 000 DT.
    expect(await screen.findByText(/^2\s000 DT$/)).toBeTruthy();
    expect(screen.getByText(/^sur un budget de 10\s000 DT$/)).toBeTruthy();
    expect(screen.getByText('2 jours sans taux, comptés 0.')).toBeTruthy();
    expect(gets(COSTS_URL)).toHaveLength(1);
    expect(await keptText()).not.toMatch(/2000000|1200000|laborCost|actualCost/);

    goOffline();
    await act(async () => undefined);
    expect(await screen.findByText('Les coûts se lisent en ligne.')).toBeTruthy();
    expect(screen.queryByText(/^2\s000 DT$/)).toBeNull();
  });

  it('opens the roll call on this worksite for whoever records it, and not for someone who only reads', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    await open(<WorksiteScreen id="rn7" />);
    await fireEvent.press(await screen.findByText('Pointer'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/team', params: { worksite: 'rn7' } });
    expect(JSON.parse(mockStore.get('chantia.attendance.worksite')!)).toEqual({ accountId: 'u1', worksiteId: 'rn7' });
  });

  it('shows no roll-call button to an account that may only read', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    await open(<WorksiteScreen id="rn7" />, [Permission.WORKSITE_READ]);
    await screen.findByText('RN7 nord');
    await waitFor(() => expect(api.history.get.some((call) => call.url === '/me/access')).toBe(true));
    expect(screen.queryByText('Pointer')).toBeNull();
  });

  it('says a worksite the person is not on is not theirs, and goes back', async () => {
    api.onGet(`${BASE}${ONE}`).reply(404, {});
    await open(<WorksiteScreen id="rn7" />);
    expect(await screen.findByText('Ce chantier n’est pas, ou plus, parmi les vôtres.')).toBeTruthy();
    expect(screen.queryByText('Réessayer')).toBeNull();
    await fireEvent.press(screen.getByText('Retour'));
    expect(router.back).toHaveBeenCalled();
  });

  it('reads a worksite kept on the phone without network, and says when it was read', async () => {
    api.onGet(`${BASE}${ONE}`).replyOnce(200, RN7);
    const queries = await open(<WorksiteScreen id="rn7" />);
    await screen.findByText('RN7 nord');
    goOffline();
    api.onGet(`${BASE}${ONE}`).networkError();
    await act(async () => {
      await queries.refetchQueries();
    });
    expect(await screen.findByText(/^Hors réseau : lu à/)).toBeTruthy();
  });

  it('tries again after a failure', async () => {
    api.onGet(`${BASE}${ONE}`).replyOnce(503, {}).onGet(`${BASE}${ONE}`).reply(200, RN7);
    await open(<WorksiteScreen id="rn7" />);
    expect(await screen.findByText('Le chantier n’a pas pu être lu.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText('RN7 nord')).toBeTruthy();
  });
});

describe('the worksites’ rules', () => {
  it('puts the late ones first, then those to check, and filters by name, code or client', () => {
    const control = worksite('c', { health: 'control' });
    expect(sortByRisk([VILLA, control, RN7]).map((w) => w.id)).toEqual(['rn7', 'c', 'villa']);
    expect(filterWorksites([VILLA, RN7], 'all', 'rn7').map((w) => w.id)).toEqual(['rn7']);
    expect(filterWorksites([VILLA, RN7, worksite('z', { client: null })], 'ok', '')).toHaveLength(2);
  });

  it('finds the phase under way, or the last when all are done', () => {
    const phase = (progress: number) => ({ label: 'p', plannedStart: null, plannedEnd: null, progress });
    expect(currentPhaseIndex({ phases: [phase(100), phase(30)] })).toBe(1);
    expect(currentPhaseIndex({ phases: [phase(100)] })).toBe(0);
    expect(currentPhaseIndex({ phases: [] })).toBe(0);
  });

  it('writes a time as hours and minutes, Latin digits', () => {
    expect(clockOf(new Date(2026, 11, 5, 8, 5).getTime())).toBe('08:05');
  });
});
