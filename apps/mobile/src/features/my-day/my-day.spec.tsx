import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { FigureAlertKind, Permission, PurchaseOrderStatus, type IAttendanceDay, type IJournalDay, type IMyWorksite, type IPurchaseOrder, type IWorksiteFigures } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { dayOf } from '@/shared/lib/site-day';
import { resetMocks, router } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { MyDay } from './my-day';

let mockHse = false;
jest.mock('@/features/hse/hse-ready', () => ({
  get HSE_READY() {
    return mockHse;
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
const TODAY = dayOf(new Date(), 0);
const YESTERDAY = dayOf(new Date(), 1);
const TOMORROW = dayOf(new Date(Date.now() + 86_400_000), 0);
const FOREMAN = [
  Permission.WORKSITE_READ,
  Permission.TIMESHEET_READ,
  Permission.TIMESHEET_RECORD,
  Permission.DELIVERY_RECORD,
  Permission.PURCHASE_READ,
  Permission.JOURNAL_READ,
  Permission.JOURNAL_WRITE,
  Permission.PROGRESS_RECORD,
];
const site = (id: string, name: string) =>
  ({ id, code: id.toUpperCase(), name, client: null, plannedStartDate: null, plannedEndDate: null, health: 'ok', progress: 40, plannedProgress: 40, delayDays: 0, phases: [], nextSteps: [], memberCount: 3 }) as IMyWorksite;
const worker = (id: string, present: boolean | null) => ({ workerId: id, workerName: id, qualification: null, present, hours: null, taskId: null, tasks: [], corrections: [] });
const ROLL: IAttendanceDay = { worksiteId: '00000000-0000-4000-8000-0000000007a7', date: TODAY, validatedAt: null, validatedBy: null, entries: [worker('a', true), worker('b', true), worker('c', false), worker('d', null)] };
const order = (id: string, expectedOn: string | null, status = PurchaseOrderStatus.ORDERED) =>
  ({ id, reference: `BC-${id}`, supplierName: 'Carrière Ben Arous', status, expectedOn, receiptStatus: 'pending', lines: [], total: 12_500_000 }) as unknown as IPurchaseOrder;
const entry = (id: string, withdrawnAt: string | null) => ({ id, withdrawnAt }) as unknown as IJournalDay['entries'][number];
const PAGE = { worksiteId: '00000000-0000-4000-8000-0000000007a7', date: TODAY, entries: [entry('n1', null), entry('n2', null), entry('n3', '2026-12-07T08:00:00.000Z')], closedAt: null } as unknown as IJournalDay;
const FIGURES = {
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
  asOf: TODAY,
  gaps: { unvalidatedDays: 0, unassignedDays: 0, unassignedExpenses: 0 },
  plan: {
    progress: 40,
    plannedEnd: null,
    forecastEnd: null,
    fragile: false,
    tasks: [],
    alerts: [
      { kind: FigureAlertKind.CONTROL_MISSING, taskId: 't1', materialId: null, label: 'Essai de plaque' },
      { kind: FigureAlertKind.CONTROL_REFUSED, taskId: 't2', materialId: null, label: 'Compactage PK 12' },
      { kind: FigureAlertKind.LATE, taskId: 't3', materialId: null, label: 'Couche de base' },
      { kind: FigureAlertKind.LATE, taskId: null, materialId: null, label: null },
    ],
  },
} as unknown as IWorksiteFigures;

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
  api.onGet(`${BASE}/auth/me`).reply(200, { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null });
  api.onGet(`${BASE}/my-worksites`).reply(200, [site('00000000-0000-4000-8000-0000000007a7', 'RN7 nord')]);
  api.onGet(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/attendance/${TODAY}`).reply(200, ROLL);
  api.onGet(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/purchase-orders`).reply(200, [order('1', YESTERDAY), order('2', TODAY), order('3', TOMORROW), order('4', null), order('5', YESTERDAY, PurchaseOrderStatus.CLOSED)]);
  api.onGet(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/journal/${TODAY}`).reply(200, PAGE);
  api.onGet(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/figures`).reply(200, FIGURES);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

async function open(permissions: Permission[] = FOREMAN, worksiteIds = ['00000000-0000-4000-8000-0000000007a7']) {
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds }] });
  await render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <I18nProvider accountLocale={null} known>
          <MyDay />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const asked = (part: string) => api.history.get.some((call) => (call.url ?? '').includes(part));

describe('my day, on the home', () => {
  it('gathers the morning: roll call, trucks due, the journal, controls and delays — and opens each on its worksite', async () => {
    await open();
    expect(await screen.findByText('Ma journée')).toBeTruthy();
    expect(await screen.findByText('2 présents, 1 absents, 1 pas encore pointés')).toBeTruthy();
    // Due today or late, still ordered: not tomorrow's, not one without a date, not a closed one.
    expect(await screen.findByText('2 livraisons attendues, dont 1 en retard')).toBeTruthy();
    expect(screen.getByText('BC-1 · Carrière Ben Arous')).toBeTruthy();
    expect(screen.queryByText(/BC-3|BC-4|BC-5/)).toBeNull();
    // A withdrawn note is not counted.
    expect(await screen.findByText('2 notes aujourd’hui')).toBeTruthy();
    expect(await screen.findByText('À contrôler : Essai de plaque')).toBeTruthy();
    expect(screen.getByText('Contrôle refusé : Compactage PK 12')).toBeTruthy();
    expect(screen.getByText('En retard : Couche de base, le chantier')).toBeTruthy();
    // Never an amount: the order's total stays out.
    expect(screen.queryByText(/12[  ]?500|DT|د\.ت/)).toBeNull();

    await fireEvent.press(screen.getByText('Pointer'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/team', params: { worksite: '00000000-0000-4000-8000-0000000007a7' } });
    await fireEvent.press(screen.getByText('Réceptionner'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/delivery', params: { worksite: '00000000-0000-4000-8000-0000000007a7' } });
    await fireEvent.press(screen.getByText('Voir la page du jour'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/journal-day', params: { worksiteId: '00000000-0000-4000-8000-0000000007a7' } });
    await fireEvent.press(screen.getByText('Avancement et contrôles'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/progress', params: { worksite: '00000000-0000-4000-8000-0000000007a7' } });
  });

  it('the day’s safety talk: under hse:report, once the flag is open — never before', async () => {
    mockHse = false;
    await open([Permission.WORKSITE_READ, Permission.HSE_REPORT]);
    expect(await screen.findByText('À contrôler : Essai de plaque')).toBeTruthy();
    expect(screen.queryByText('Causerie du jour')).toBeNull();
  });

  it('the day’s safety talk opens on its worksite; without hse:report, not offered', async () => {
    mockHse = true;
    await open([Permission.WORKSITE_READ, Permission.HSE_REPORT]);
    await fireEvent.press(await screen.findByText('Tenir la causerie'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/safety-talk', params: { worksite: '00000000-0000-4000-8000-0000000007a7' } });
    mockHse = false;
  });

  it('shows a line only with its right on that worksite — and asks nothing it may not read', async () => {
    // The flag open: only the right keeps the safety talk away.
    mockHse = true;
    await open([Permission.WORKSITE_READ]);
    expect(await screen.findByText('À contrôler : Essai de plaque')).toBeTruthy();
    mockHse = false;
    expect(screen.queryByText('Pointage du jour')).toBeNull();
    expect(screen.queryByText('Livraisons attendues')).toBeNull();
    expect(screen.queryByText('Journal de chantier')).toBeNull();
    // Nothing to record: no way to the progress screen.
    expect(screen.queryByText('Avancement et contrôles')).toBeNull();
    expect(screen.queryByText('Causerie du jour')).toBeNull();
    expect(asked('/attendance/') || asked('/purchase-orders') || asked('/journal/')).toBe(false);
  });

  it('shows the roll call only to one who may read it — marking without reading asks nothing', async () => {
    await open([Permission.WORKSITE_READ, Permission.TIMESHEET_RECORD, Permission.TIMESHEET_MANAGE]);
    expect(await screen.findByText('À contrôler : Essai de plaque')).toBeTruthy();
    expect(screen.queryByText('Pointage du jour')).toBeNull();
    expect(asked('/attendance/')).toBe(false);
  });

  it('keeps the rights of another worksite to that one', async () => {
    api.onGet(`${BASE}/my-worksites`).reply(200, [site('00000000-0000-4000-8000-0000000007a7', 'RN7 nord'), site('villa', 'Villa Gammarth')]);
    api.onGet(`${BASE}/worksites/villa/figures`).reply(200, { ...FIGURES, worksiteId: 'villa', plan: { ...FIGURES.plan!, alerts: [] } });
    // The rights are held on RN7 only; the villa is read with worksite:read alone.
    api.onGet(`${BASE}/me/access`).reply(200, {
      accesses: [
        { profileId: 'p1', profileName: 'Chef', permissions: FOREMAN, allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] },
        { profileId: 'p2', profileName: 'Lecteur', permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: ['villa'] },
      ],
    });
    await render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SessionProvider>
          <I18nProvider accountLocale={null} known>
            <MyDay />
          </I18nProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Pointage du jour')).toBeTruthy();
    await fireEvent.press(screen.getByText('Villa Gammarth'));
    expect(await screen.findByText('Aucun contrôle en attente, aucune tâche en retard.')).toBeTruthy();
    expect(screen.queryByText('Pointage du jour')).toBeNull();
    expect(screen.queryByText('Livraisons attendues')).toBeNull();
    expect(asked('/worksites/villa/attendance') || asked('/worksites/villa/purchase-orders') || asked('/worksites/villa/journal')).toBe(false);
  });

  it('offline, says what is read online, and what was never kept', async () => {
    // No network: the API does not answer; the worksites list, kept from yesterday, stands for itself here.
    api.onGet(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/attendance/${TODAY}`).networkError();
    api.onGet(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/purchase-orders`).networkError();
    goOffline();
    await open();
    await act(async () => undefined);
    expect(await screen.findByText('Ma journée')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText('Se lit en ligne.')).toHaveLength(2));
    // The roll call and the orders are read from the phone offline: nothing kept here yet.
    await waitFor(() => expect(screen.getAllByText('Pas lu, et rien de gardé sur ce téléphone : réessayez en ligne.')).toHaveLength(2));
  });
});
