import AsyncStorage from '@react-native-async-storage/async-storage';
import { dt } from '@/test/money';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { I18nManager } from 'react-native';
import { daysUntil, FigureAlertKind, MaterialUnit, Permission, siteToday, type IMyWorksite, type IWorksiteContract, type IWorksiteCosts, type IWorksiteFigures } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { SessionProvider } from '@/features/session/session-provider';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { keep } from '@/shared/offline/device-store';
import { resetMocks, router } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { formatDay, keptWhen } from '@/features/journal/model/day';
import { dayOf } from '@/shared/lib/site-day';
import { deadlineOf } from './model/deadline';
import { currentPhaseIndex, filterWorksites, sortByRisk } from './model/worksites';
import { isKeptDeadline, isKeptWorksite } from './storage';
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
const RN7 = worksite('00000000-0000-4000-8000-0000000007a7', { name: 'RN7 nord', health: 'late', delayDays: 3, progress: 40 });
const VILLA = worksite('villa', { name: 'Villa Gammarth', client: 'Particulier' });
const COSTS: IWorksiteCosts = {
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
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
  accesses: [{ profileId: 'p1', profileName: 'Profil', permissions, allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7', 'villa'] }],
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

/** A quantity with its unit, isolated left to right as the screen shows it. */
const ltr = (text: string) => `\u2066${text}\u2069`;

describe('the worksites, on the API', () => {
  it('lists the person’s worksites, the late ones first', async () => {
    api.onGet(`${BASE}/my-worksites`).reply(200, [VILLA, RN7]);
    await open(<WorksitesScreen />);

    expect(await screen.findByText('RN7 nord')).toBeTruthy();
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
    expect(await screen.findByText('متأخّرة')).toBeTruthy();
    expect(screen.getByLabelText('6 أشخاص')).toBeTruthy();
    rtl.restore();
  });
});

describe('a worksite, on the API', () => {
  const ONE = `/my-worksites/00000000-0000-4000-8000-0000000007a7`;
  const COSTS_URL = `/worksites/00000000-0000-4000-8000-0000000007a7/costs`;

  it('shows its figures, phases and next steps, and no costs without budget:read — not even asked', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    api.onGet(`${BASE}${COSTS_URL}`).reply(200, COSTS);
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />);

    expect(await screen.findByText('RN7 nord')).toBeTruthy();
    expect(screen.getByText('3 jours')).toBeTruthy();
    expect(screen.getByText('Prévu : 45 %')).toBeTruthy();
    expect(screen.getByText('personnes affectées')).toBeTruthy();
    expect(screen.getByText('Du 2026-10-01 au 2027-03-31')).toBeTruthy();
    expect(screen.getByText('Couche de base')).toBeTruthy();
    // The tabs wait for the account's rights (#701), which may come after the worksite's name.
    expect(await screen.findByText('Activité')).toBeTruthy();
    // « Activité » first, « Phases » chosen: the worksite opens on its phases.
    expect(screen.getAllByRole('tab').map((tab) => tab.props.accessibilityState.selected)).toEqual([false, true, false, false]);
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
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, MANAGER);
    await screen.findByText('RN7 nord');

    await fireEvent.press(await screen.findByText('Coûts'));
    expect(await screen.findByText('Dépenses et sous-traitance')).toBeTruthy();
    expect(screen.getByText('Les contrats comptent au travail constaté, pas aux paiements.')).toBeTruthy();
    // Millimes: 2 000 000 is 2 000 DT.
    expect(await screen.findByText(dt('2 000,000 DT'))).toBeTruthy();
    expect(screen.getByText(`sur un budget de ${dt('10 000,000 DT')}`)).toBeTruthy();
    expect(screen.getByText('2 jours sans taux, comptés 0.')).toBeTruthy();
    expect(gets(COSTS_URL)).toHaveLength(1);
    expect(await keptText()).not.toMatch(/(?<!\d)(?:2000000|1200000)(?!\d)|laborCost|actualCost/);

    goOffline();
    await act(async () => undefined);
    expect(await screen.findByText('Les coûts se lisent en ligne.')).toBeTruthy();
    expect(screen.queryByText(dt('2 000,000 DT'))).toBeNull();
  });

  it('opens the roll call on this worksite for whoever records it, and not for someone who only reads', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />);
    await fireEvent.press(await screen.findByText('Pointer'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/team', params: { worksite: '00000000-0000-4000-8000-0000000007a7' } });
    expect(JSON.parse(mockStore.get('chantia.attendance.worksite')!)).toEqual({ accountId: 'u1', worksiteId: '00000000-0000-4000-8000-0000000007a7' });
  });

  it('opens the planning to whoever reads the worksite, worksite:read alone (docs/24)', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, [Permission.WORKSITE_READ]);
    await fireEvent.press(await screen.findByText('Voir le planning'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/planning', params: { worksite: '00000000-0000-4000-8000-0000000007a7' } });
  });

  it('shows no roll-call button to an account that may only read', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, [Permission.WORKSITE_READ]);
    await screen.findByText('RN7 nord');
    await waitFor(() => expect(api.history.get.some((call) => call.url === '/me/access')).toBe(true));
    expect(screen.queryByText('Pointer')).toBeNull();
  });

  it('says a worksite the person is not on is not theirs, and goes back', async () => {
    api.onGet(`${BASE}${ONE}`).reply(404, {});
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText('Ce chantier n’est pas, ou plus, parmi les vôtres.')).toBeTruthy();
    expect(screen.queryByText('Réessayer')).toBeNull();
    await fireEvent.press(screen.getByText('Retour'));
    expect(router.back).toHaveBeenCalled();
  });

  it('reads a worksite kept on the phone without network, and says when it was read', async () => {
    api.onGet(`${BASE}${ONE}`).replyOnce(200, RN7);
    const queries = await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />);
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
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText('Le chantier n’a pas pu être lu.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText('RN7 nord')).toBeTruthy();
  });
});

describe('a worksite’s quantities, on the API', () => {
  const ONE = `/my-worksites/00000000-0000-4000-8000-0000000007a7`;
  const FIGURES_URL = `/worksites/00000000-0000-4000-8000-0000000007a7/figures`;
  const GAPS_ONLY: IWorksiteFigures = { worksiteId: '00000000-0000-4000-8000-0000000007a7', asOf: '2026-12-06', gaps: { unvalidatedDays: 3, unassignedDays: 1, unassignedExpenses: 0 } };
  const FULL: IWorksiteFigures = {
    worksiteId: '00000000-0000-4000-8000-0000000007a7',
    asOf: '2026-12-06',
    gaps: { unvalidatedDays: 0, unassignedDays: 0, unassignedExpenses: 0 },
    plan: {
      progress: 40,
      plannedEnd: '2027-03-01',
      forecastEnd: '2027-03-20',
      fragile: true,
      tasks: [
        { taskId: 't1', parentId: null, label: 'Couche de base', isControl: false, progress: 40, plannedStart: null, plannedEnd: '2027-03-01', forecastEnd: '2027-03-20', fragile: true },
        { taskId: 't2', parentId: null, label: 'Essai de plaque', isControl: true, progress: 0, plannedStart: '2026-12-01', plannedEnd: null, forecastEnd: null, fragile: false },
      ],
      alerts: [
        { kind: FigureAlertKind.LATE, taskId: 't1', materialId: null, label: 'Couche de base' },
        { kind: FigureAlertKind.CONTROL_MISSING, taskId: 't2', materialId: null, label: null },
        { kind: FigureAlertKind.LATE, taskId: 'gone', materialId: null, label: null },
        { kind: FigureAlertKind.CONTROL_REFUSED, taskId: 't2', materialId: null, label: 'Essai de plaque' },
        // A kind from a newer API: left out, never said as « late ».
        { kind: 'madeUp' as FigureAlertKind, taskId: 't1', materialId: null, label: 'Couche de base' },
      ],
    },
    materials: {
      materials: [
        { materialId: 'm1', labels: { fr: 'Grave 0/31,5', ar: 'حصى 0/31,5' }, label: null, unit: MaterialUnit.TONNE, received: 42.5, needed: 35, neededUnit: MaterialUnit.TONNE, comparable: true, overconsumed: true },
        { materialId: 'm2', labels: { fr: 'Sable', ar: 'رمل' }, label: null, unit: MaterialUnit.CUBIC_METRE, received: 12, needed: 20, neededUnit: MaterialUnit.TONNE, comparable: false, overconsumed: false },
        { materialId: 'm3', labels: {}, label: 'Bordures T2 de la société', unit: MaterialUnit.BAG, received: 6, needed: null, neededUnit: null, comparable: false, overconsumed: false },
      ],
      alerts: [{ kind: FigureAlertKind.OVERCONSUMPTION, taskId: null, materialId: 'm1', label: null }],
    },
  };

  it('what is left to enter not sent (an outside party): no block at all — the planning still there', async () => {
    const { gaps: _company, ...outside } = FULL;
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    api.onGet(`${BASE}${FIGURES_URL}`).reply(200, outside);
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />);
    await fireEvent.press(await screen.findByText('Grandeurs'));
    expect(await screen.findByText(/Grave 0\/31,5/)).toBeTruthy();
    expect(screen.queryByText('À saisir')).toBeNull();
    expect(screen.queryByText(/Rien ne manque/)).toBeNull();
  });

  it('worksite:read no longer held on this worksite: no « Activité » tab, the feed never asked', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, FOREMAN.filter((one) => one !== Permission.WORKSITE_READ));
    await screen.findByText('RN7 nord');
    expect(screen.queryByText('Activité')).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.history.get.filter((call) => call.url?.includes('/activity'))).toEqual([]);
  });

  it('shows what is missing, in numbers, and nothing of a block the API left out — online, never on the phone', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    api.onGet(`${BASE}${FIGURES_URL}`).reply(200, GAPS_ONLY);
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />);
    await screen.findByText('RN7 nord');
    expect(gets(FIGURES_URL)).toEqual([]);

    // The activity feed has its tab (docs/26 §6), read only once chosen: nothing on the worksite's opening.
    // The tab waits for the account's rights (worksite:read, #701), which may come after the worksite's name: wait for it.
    expect(await screen.findByText('Activité')).toBeTruthy();
    expect(api.history.get.filter((call) => call.url?.includes('/activity'))).toEqual([]);
    // Chosen: read, online.
    api.onGet(new RegExp('/worksites/00000000-0000-4000-8000-0000000007a7/activity')).reply(200, { items: [], nextCursor: null, trackedSince: '2026-12-01' });
    await fireEvent.press(screen.getByText('Activité'));
    expect(await screen.findByText('Rien pour l’instant sur ce chantier.')).toBeTruthy();
    expect(api.history.get.filter((call) => call.url?.includes('/activity'))).toHaveLength(1);
    await fireEvent.press(screen.getByText('Grandeurs'));
    // Days to validate: dates; days on no task: one per worker (#269).
    expect(await screen.findByText('3 jours à valider')).toBeTruthy();
    expect(screen.getByText('1 journée-ouvrier sans tâche')).toBeTruthy();
    expect(screen.queryByText(/dépense/)).toBeNull();
    expect(screen.queryByText('Planning')).toBeNull();
    expect(screen.queryByText('Matériaux reçus')).toBeNull();
    expect(await keptText()).not.toMatch(/unvalidatedDays|figures/);

    goOffline();
    await act(async () => undefined);
    expect(await screen.findByText('Les grandeurs se lisent en ligne.')).toBeTruthy();
    expect(screen.queryByText(/à valider/)).toBeNull();
  });

  it('shows the plan against its dates and the materials against the needs — compared only in one unit, never an amount', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    api.onGet(`${BASE}${FIGURES_URL}`).reply(200, FULL);
    // The plan for whoever reads the worksite; the materials with purchase:read there (#280).
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, [...FOREMAN, Permission.PURCHASE_READ]);
    await fireEvent.press(await screen.findByText('Grandeurs'));

    expect(await screen.findByText('Rien ne manque.')).toBeTruthy();
    expect(screen.getByText('Avancement : 40 %')).toBeTruthy();
    expect(screen.getByText('Au dimanche 6 décembre 2026')).toBeTruthy();
    expect(screen.getByText('Fin prévue : lundi 1 mars 2027')).toBeTruthy();
    expect(screen.getByText('Fin estimée au rythme actuel : samedi 20 mars 2027')).toBeTruthy();
    expect(screen.queryByText(/^(Au|Fin).*\d{4}-\d{2}-\d{2}/)).toBeNull();
    expect(screen.getByText('Estimation fragile : l’avancement est encore faible.')).toBeTruthy();
    expect(screen.getByText('Couche de base : en retard')).toBeTruthy();
    expect(screen.getByText('Essai de plaque : contrôle pas fait')).toBeTruthy();
    expect(screen.getByText('Essai de plaque : contrôle refusé')).toBeTruthy();
    expect(screen.getAllByText('Couche de base : en retard')).toHaveLength(1);
    // A task gone from the plan read: its delay is still said, never hidden.
    expect(screen.getByText('Une tâche : en retard')).toBeTruthy();
    expect(screen.getAllByText(/en retard$/)).toHaveLength(2);

    // A catalog material by its labels, an organization's own by its label.
    expect(screen.getByText('Grave 0/31,5')).toBeTruthy();
    expect(screen.getByText('Bordures T2 de la société')).toBeTruthy();
    expect(screen.getByText(`Reçu : ${ltr('42,5 t')}`)).toBeTruthy();
    // A unit agreed with its number, as on the web: « 6 sacs ».
    expect(screen.getByText(`Reçu : ${ltr('6 sacs')}`)).toBeTruthy();
    expect(screen.getAllByText('Plus reçu que nécessaire')).toHaveLength(1);
    // m³ received, t needed: said, not compared.
    expect(screen.getByText(`Besoin des tâches : ${ltr('20 t')}`)).toBeTruthy();
    expect(screen.getByText('Unités différentes : pas comparé.')).toBeTruthy();
    expect(screen.getByText('Aucune tâche n’en a besoin.')).toBeTruthy();
    expect(screen.queryByText(/DT|د\.ت/)).toBeNull();
  });

  it('shows the plan to a foreman who does not see the purchases — and no materials, their block not served', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    const { materials: _absent, ...served } = FULL;
    api.onGet(`${BASE}${FIGURES_URL}`).reply(200, served);
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, FOREMAN);
    await fireEvent.press(await screen.findByText('Grandeurs'));

    expect(await screen.findByText('Avancement : 40 %')).toBeTruthy();
    expect(screen.getByText('Essai de plaque : contrôle refusé')).toBeTruthy();
    expect(screen.queryByText('Matériaux reçus')).toBeNull();
  });

  it('never says « more than needed » across two units, even if told so', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    const odd = { ...FULL, materials: { materials: [{ ...FULL.materials!.materials[1], overconsumed: true }], alerts: [] } };
    api.onGet(`${BASE}${FIGURES_URL}`).reply(200, odd);
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />);
    await fireEvent.press(await screen.findByText('Grandeurs'));
    expect(await screen.findByText('Unités différentes : pas comparé.')).toBeTruthy();
    expect(screen.queryByText('Plus reçu que nécessaire')).toBeNull();
  });

  it('speaks Arabic, plurals included', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    api.onGet(`${BASE}${FIGURES_URL}`).reply(200, GAPS_ONLY);
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, FOREMAN, 'ar');
    await fireEvent.press(await screen.findByText('الكميات'));
    expect(await screen.findByText('3 أيام يستنّاو المصادقة')).toBeTruthy();
    expect(screen.getByText('نهار خدمة متاع عامل من غير مهمة')).toBeTruthy();
  });
});

describe('a copy kept on another day', () => {
  const YESTERDAY = Date.now() - 86_400_000;
  const said = `Hors réseau : lu le ${formatDay(dayOf(new Date(YESTERDAY), 0), 'fr')} à `;

  it('says the day it was read, the list and the worksite — never as this morning’s', async () => {
    await keep('u1', 'worksites.list', [RN7], YESTERDAY);
    await keep('u1', 'worksites.one.00000000-0000-4000-8000-0000000007a7', RN7, YESTERDAY);
    goOffline();
    api.onGet(`${BASE}/my-worksites`).networkError();
    api.onGet(`${BASE}/my-worksites/00000000-0000-4000-8000-0000000007a7`).networkError();
    await open(<WorksitesScreen />);
    expect(await screen.findByText(new RegExp(`^${said}\\d\\d:\\d\\d\\.$`))).toBeTruthy();
    await screen.unmount();

    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText(new RegExp(`^${said}\\d\\d:\\d\\d\\.$`))).toBeTruthy();
  });
});

describe('the market’s time to complete (docs/28)', () => {
  const ONE = `/my-worksites/00000000-0000-4000-8000-0000000007a7`;
  const CONTRACT_URL = `/worksites/00000000-0000-4000-8000-0000000007a7/contract`;
  const READER = [...FOREMAN, Permission.CONTRACT_READ];
  const dayIn = (days: number) => siteToday(new Date(Date.now() + days * 86_400_000));
  const sheet = (over: Partial<IWorksiteContract> = {}): IWorksiteContract => ({
    worksiteId: '00000000-0000-4000-8000-0000000007a7',
    label: 'Marché RN7',
    tenderNumber: 'AO 03/2027',
    lot: 'Lot 2',
    durationDays: 180,
    orderToStartDate: '2026-07-01',
    contractualEndDate: dayIn(12),
    vatPermille: 190,
    retentionPermille: 100,
    performanceBondPermille: 30,
    penaltyPerDayDivisor: 2000,
    penaltyCapPermille: 50,
    warrantyMonths: 12,
    priceRevision: false,
    sources: {},
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...over,
  });
  const endsOn = (day: string, when: string) => `Fin du marché : ${formatDay(day, 'fr')} · ${when}`;

  it('says its last day and the days left, keeps only its three facts, and says them again offline', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    api.onGet(`${BASE}${CONTRACT_URL}`).reply(200, sheet());
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, READER);
    expect(await screen.findByText(endsOn(dayIn(12), 'J-12'))).toBeTruthy();
    // Kept: the time to complete, never the sheet's references nor its rates.
    const kept = await keptText();
    expect(kept).toContain('contractualEndDate');
    expect(kept).not.toMatch(/AO 03|Lot 2|Marché RN7|vatPermille|penalty|retention|warranty/);
    await screen.unmount();

    goOffline();
    api.onGet(`${BASE}${ONE}`).networkError();
    api.onGet(`${BASE}${CONTRACT_URL}`).networkError();
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, READER);
    expect(await screen.findByText(endsOn(dayIn(12), 'J-12'))).toBeTruthy();
  });

  it('says the days late once past, the last day as such, and its time alone before the order to start', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    api.onGet(`${BASE}${CONTRACT_URL}`).replyOnce(200, sheet({ contractualEndDate: dayIn(-3) }));
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, READER);
    expect(await screen.findByText(endsOn(dayIn(-3), '+3 j de retard'))).toBeTruthy();
    await screen.unmount();

    api.onGet(`${BASE}${CONTRACT_URL}`).replyOnce(200, sheet({ contractualEndDate: dayIn(0) }));
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, READER);
    expect(await screen.findByText(endsOn(dayIn(0), 'dernier jour'))).toBeTruthy();
    await screen.unmount();

    api.onGet(`${BASE}${CONTRACT_URL}`).replyOnce(200, sheet({ orderToStartDate: null, contractualEndDate: null }));
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, READER);
    expect(await screen.findByText('Délai du marché : 180 jours · ordre de service pas encore donné')).toBeTruthy();
  });

  it('says nothing without a market sheet, and is not even asked without contract:read', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    api.onGet(`${BASE}${CONTRACT_URL}`).reply(200, null);
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, READER);
    await screen.findByText('RN7 nord');
    await waitFor(() => expect(gets(CONTRACT_URL)).toHaveLength(1));
    // Only the way into the sheet, which says there is none yet.
    expect(screen.queryByText(/(Fin|Délai) du marché/)).toBeNull();
    await screen.unmount();

    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, FOREMAN);
    await screen.findByText('RN7 nord');
    expect(gets(CONTRACT_URL)).toHaveLength(1);
  });

  it('speaks Arabic', async () => {
    api.onGet(`${BASE}${ONE}`).reply(200, RN7);
    api.onGet(`${BASE}${CONTRACT_URL}`).reply(200, sheet());
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, READER, 'ar');
    expect(await screen.findByText(`آخر نهار في الصفقة: ${formatDay(dayIn(12), 'ar')} · باقي 12 نهار`)).toBeTruthy();
  });

  it('reads back only its three facts, as this app writes them', () => {
    const kept = deadlineOf(sheet())!;
    expect(Object.keys(kept).sort()).toEqual(['contractualEndDate', 'durationDays', 'orderToStartDate']);
    expect(isKeptDeadline(kept)).toBe(true);
    expect(isKeptDeadline(null)).toBe(true);
    expect(isKeptDeadline({ ...kept, amountExclTax: 1 })).toBe(false);
    expect(isKeptDeadline({ ...kept, contractualEndDate: '30/01/2027' })).toBe(false);
    expect(isKeptDeadline({ ...kept, durationDays: -1 })).toBe(false);
    expect(deadlineOf(null)).toBeNull();
    expect(deadlineOf(sheet({ durationDays: null, contractualEndDate: null }))).toBeNull();
    expect(daysUntil('2027-01-30', '2027-01-18')).toBe(12);
    expect(daysUntil('2027-03-01', '2027-02-27')).toBe(2);
    expect(daysUntil('2027-01-30', '2027-02-02')).toBe(-3);
    // The phone's « J-n » is shared's, the web's too: 0 on the last day, nothing from what is not a day.
    expect(daysUntil('2027-01-30', '2027-01-30')).toBe(0);
    expect(daysUntil('30/01/2027', '2027-01-18')).toBeNull();
  });
});

describe('the worksites’ rules', () => {
  it('puts the late ones first, then those to check, and filters by name, code or client', () => {
    const control = worksite('c', { health: 'control' });
    expect(sortByRisk([VILLA, control, RN7]).map((w) => w.id)).toEqual(['00000000-0000-4000-8000-0000000007a7', 'c', 'villa']);
    expect(filterWorksites([VILLA, RN7], 'all', '00000000-0000-4000-8000-0000000007a7').map((w) => w.id)).toEqual(['00000000-0000-4000-8000-0000000007a7']);
    expect(filterWorksites([VILLA, RN7, worksite('z', { client: null })], 'ok', '')).toHaveLength(2);
  });

  it('finds the phase under way, or the last when all are done', () => {
    const phase = (progress: number) => ({ label: 'p', plannedStart: null, plannedEnd: null, progress });
    expect(currentPhaseIndex({ phases: [phase(100), phase(30)] })).toBe(1);
    expect(currentPhaseIndex({ phases: [phase(100)] })).toBe(0);
    expect(currentPhaseIndex({ phases: [] })).toBe(0);
  });

  it('dates a copy on the site’s clock: read at 23:50 and shown at 00:10, it is yesterday’s', () => {
    // Tunis is UTC+1: 22:50Z is 23:50 on the 7th there, 23:10Z already 00:10 on the 8th — the same UTC day.
    expect(keptWhen(Date.parse('2026-12-07T22:50:00Z'), 'fr', new Date('2026-12-07T23:10:00Z'))).toEqual({ today: false, day: formatDay('2026-12-07', 'fr'), time: '23:50' });
    expect(keptWhen(Date.parse('2026-12-07T23:05:00Z'), 'fr', new Date('2026-12-07T23:10:00Z'))).toEqual({ today: true, day: formatDay('2026-12-08', 'fr'), time: '00:05' });
    expect(keptWhen(Date.parse('2026-12-07T06:45:00Z'), 'ar', new Date('2026-12-07T16:00:00Z'))).toMatchObject({ today: true, time: '07:45' });
  });
});
