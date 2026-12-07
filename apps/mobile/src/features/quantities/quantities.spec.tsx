import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { ApiError, Permission, PlanNodeLevel, type IQuantityEntry, type ITaskContractItem, type IWorksitePlan } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { siteDay } from '@/features/attendance/model/attendance';
import { SessionProvider } from '@/features/session/session-provider';
import { ControlQueueProvider } from '@/features/worksites/offline/control-queue-provider';
import { ProgressScreen } from '@/features/worksites/ui/progress-screen';
import { apiClient, NetworkError, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks, router } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { dayBefore, entryOf, quantityError, type QuantityForm } from './model/quantity';
import { QuantityScreen } from './ui/quantity-screen';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const ITEMS_URL = `${BASE}/worksite-tasks/enrobe/contract-items`;
const RECENT_URL = `${BASE}/worksites/rn7/quantities`;
const recordUrl = (shareId: string) => `${BASE}/task-contract-items/${shareId}/quantities`;
const full = (url?: string) => (url?.startsWith('http') ? url : `${BASE}${url}`);
const FOREMAN = [Permission.WORKSITE_READ, Permission.PROGRESS_RECORD, Permission.CONTRACT_READ, Permission.QUANTITY_RECORD];

const share = (id: string, more: Partial<ITaskContractItem> = {}): ITaskContractItem => ({
  id,
  taskId: 'enrobe',
  contractItemId: `item-${id}`,
  number: '3.1',
  label: 'Bordures T2',
  unit: 'ml',
  plannedQuantity: 100,
  plannedPkStartM: 1200,
  plannedPkEndM: 1650,
  dailyRate: null,
  done: 40,
  ...more,
});
const entry = (more: Partial<IQuantityEntry> = {}): IQuantityEntry => ({
  id: 'q1',
  worksiteId: 'rn7',
  taskId: 'enrobe',
  contractItemId: 'item-s1',
  taskContractItemId: 's1',
  doneOn: siteDay(),
  quantity: 12.5,
  pkStartM: 1200,
  pkEndM: 1250,
  note: null,
  enteredById: 'u1',
  createdAt: '2026-12-07T08:00:00Z',
  corrections: 0,
  ...more,
});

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
  api.onGet(RECENT_URL).reply(200, []);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

let client: QueryClient;
async function open(ui: React.ReactElement = <QuantityScreen worksiteId="rn7" taskId="enrobe" taskLabel="Chaussée › Enrobés" />, permissions = FOREMAN, locale: string | null = null) {
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: ['rn7'] }] });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          <ControlQueueProvider>{ui}</ControlQueueProvider>
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const posts = () => api.history.post.filter((call) => call.url?.includes('/task-contract-items/')).map((call) => ({ url: full(call.url), body: JSON.parse(call.data) }));
const form = (more: Partial<QuantityForm> = {}): QuantityForm => ({ doneOn: '2026-12-07', quantity: '12,5', pkStart: '', pkEnd: '', note: '', ...more });

describe('a quantity, checked before it is sent', () => {
  it('sends a quantity typed the site’s way, a stretch with both ends, a note trimmed', () => {
    expect(entryOf(form({ pkStart: '1+200', pkEnd: ' 1 + 250 ', note: '  Côté droit ' }))).toEqual({
      entry: { doneOn: '2026-12-07', quantity: 12.5, pkStartM: 1200, pkEndM: 1250, note: 'Côté droit' },
    });
    expect(entryOf(form({ quantity: '7.250' }))).toEqual({ entry: { doneOn: '2026-12-07', quantity: 7.25, pkStartM: null, pkEndM: null, note: null } });
  });

  it('says what is wrong rather than sending what the API would refuse', () => {
    expect(entryOf(form({ quantity: '0' }))).toEqual({ problem: 'quantity' });
    expect(entryOf(form({ quantity: '1,2345' }))).toEqual({ problem: 'quantity' });
    expect(entryOf(form({ quantity: '' }))).toEqual({ problem: 'quantity' });
    expect(entryOf(form({ pkStart: '1+200' }))).toEqual({ problem: 'pkBothEnds' });
    expect(entryOf(form({ pkEnd: '1+200' }))).toEqual({ problem: 'pkBothEnds' });
    expect(entryOf(form({ pkStart: '1200', pkEnd: '1+300' }))).toEqual({ problem: 'pk' });
    expect(entryOf(form({ quantity: '10000001' }))).toEqual({ problem: 'quantity' });
    expect(entryOf(form({ quantity: '10000000' }))).toMatchObject({ entry: { quantity: 10_000_000 } });
    // A point on the road, as the API takes it.
    expect(entryOf(form({ pkStart: '1+300', pkEnd: '1+300' }))).toMatchObject({ entry: { pkStartM: 1300, pkEndM: 1300 } });
    expect(entryOf(form({ pkStart: '1+300', pkEnd: '1+200' }))).toEqual({ problem: 'pkOrder' });
  });

  it('reads the API’s refusals by their code, then their status', () => {
    const refused = (status: number, code?: string) => new ApiError(status, 'x', code ? [{ field: 'doneOn', code, message: 'x' }] : undefined);
    expect(quantityError(refused(400, 'form.errors.dayInFuture'))).toBe('dayInFuture');
    expect(quantityError(refused(400, 'form.errors.dayTooEarly'))).toBe('dayTooEarly');
    expect(quantityError(refused(409, 'form.errors.worksiteCompleted'))).toBe('worksiteCompleted');
    expect(quantityError(refused(400, 'form.errors.pkOrder'))).toBe('pkOrder');
    expect(quantityError(refused(403))).toBe('notYours');
    expect(quantityError(refused(404))).toBe('notYours');
    expect(quantityError(refused(400))).toBe('invalid');
    expect(quantityError(refused(500))).toBe('failed');
    expect(quantityError(new NetworkError(false))).toBe('offline');
    expect(quantityError(new NetworkError(true))).toBe('failed');
    expect(quantityError(new TypeError('x'))).toBe('failed');
  });

  it('counts the day before on the calendar, whatever the month', () => {
    expect(dayBefore('2026-12-01')).toBe('2026-11-30');
    expect(dayBefore('2027-01-01')).toBe('2026-12-31');
    expect(dayBefore('2028-03-01')).toBe('2028-02-29');
  });
});

describe('the quantities of the day, on the phone', () => {
  it('records a quantity on the task’s only item, with its stretch, then reads what is done again', async () => {
    api
      .onGet(ITEMS_URL)
      .replyOnce(200, [share('s1')])
      .onGet(ITEMS_URL)
      .reply(200, [share('s1', { done: 52.5 })]);
    api.onPost(recordUrl('s1')).reply(201, entry());
    await open();

    expect(await screen.findByText('Prévu 100 ml · fait 40 ml · reste 60 ml')).toBeTruthy();
    expect(screen.getByText('Prévu du PK 1+200 au PK 1+650')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Quantité réalisée, en ml'), '12,5');
    await fireEvent.changeText(screen.getByLabelText('PK de début'), '1+200');
    await fireEvent.changeText(screen.getByLabelText('PK de fin'), '1+250');
    await fireEvent.press(screen.getByText('Enregistrer la quantité'));

    expect(await screen.findByText('Quantité enregistrée. L’avancement de la tâche suit.')).toBeTruthy();
    expect(posts()).toEqual([{ url: recordUrl('s1'), body: { doneOn: siteDay(), quantity: 12.5, pkStartM: 1200, pkEndM: 1250, note: null } }]);
    expect(await screen.findByText('Prévu 100 ml · fait 52,5 ml · reste 47,5 ml')).toBeTruthy();
    // Cleared for the next one, the day kept.
    expect(screen.getByLabelText('Quantité réalisée, en ml').props.value).toBe('');
  });

  it('never keeps nor shows a price, even when the account reads the budget', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1', { unitPrice: 45_000, plannedValue: 4_500_000 })]);
    await open();
    expect(await screen.findByText('Prévu 100 ml · fait 40 ml · reste 60 ml')).toBeTruthy();
    const kept = client.getQueryCache().findAll({ queryKey: ['quantities'] }).map((query) => query.state.data);
    expect(JSON.stringify(kept)).not.toMatch(/unitPrice|plannedValue|45000|4500000/);
    expect(screen.queryByText(/45/)).toBeNull();
  });

  it('asks which item when the task covers several, on the day chosen', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1'), share('s2', { number: '3.2', label: 'Caniveaux', unit: 'm³', plannedPkStartM: null, plannedPkEndM: null })]);
    api.onPost(recordUrl('s2')).reply(201, entry({ taskContractItemId: 's2' }));
    await open();
    expect(await screen.findByText('3.2 · Caniveaux')).toBeTruthy();
    expect(screen.queryByText('Enregistrer la quantité')).toBeNull();

    await fireEvent.press(screen.getByText('3.2 · Caniveaux'));
    expect(screen.queryByText(/Prévu du PK/)).toBeNull();
    await fireEvent.press(screen.getByText('Hier'));
    await fireEvent.changeText(screen.getByLabelText('Quantité réalisée, en m³'), '3');
    await fireEvent.press(screen.getByText('Enregistrer la quantité'));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]!.body).toMatchObject({ doneOn: dayBefore(siteDay()), quantity: 3 });
  });

  it('says what is wrong before sending anything, and the API’s refusal in its words', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1')]);
    api.onPost(recordUrl('s1')).reply(409, { message: 'x', errors: [{ field: 'doneOn', code: 'form.errors.worksiteCompleted', message: 'x' }] });
    await open();
    await fireEvent.changeText(await screen.findByLabelText('Quantité réalisée, en ml'), '5');
    await fireEvent.changeText(screen.getByLabelText('PK de début'), '1+200');
    await fireEvent.press(screen.getByText('Enregistrer la quantité'));
    expect(await screen.findByText('Le tronçon a ses deux PK, ou aucun.')).toBeTruthy();
    expect(posts()).toEqual([]);

    await fireEvent.changeText(screen.getByLabelText('PK de début'), '');
    await fireEvent.press(screen.getByText('Enregistrer la quantité'));
    expect(await screen.findByText('Ce chantier est terminé : il ne prend plus de quantités.')).toBeTruthy();
    // Refused: what was typed stays, to be seen.
    expect(screen.getByLabelText('Quantité réalisée, en ml').props.value).toBe('5');
  });

  it('sends once while the answer is awaited: the button waits with it', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1')]);
    let answer: (value: [number, object]) => void = () => undefined;
    api.onPost(recordUrl('s1')).reply(() => new Promise((resolve) => (answer = resolve)));
    await open();
    await fireEvent.changeText(await screen.findByLabelText('Quantité réalisée, en ml'), '5');
    await fireEvent.press(screen.getByText('Enregistrer la quantité'));
    await waitFor(() => expect(posts()).toHaveLength(1));
    await fireEvent.press(screen.getByText('Enregistrer la quantité'));
    expect(posts()).toHaveLength(1);
    await act(async () => answer([201, entry()]));
    expect(await screen.findByText('Quantité enregistrée. L’avancement de la tâche suit.')).toBeTruthy();
  });

  it('shows what was entered on the task today, before it is entered twice', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1')]);
    api.onGet(RECENT_URL).reply(200, [entry(), entry({ id: 'q0', doneOn: dayBefore(siteDay()), quantity: 99 })]);
    await open();
    expect(await screen.findByText('Saisi aujourd’hui')).toBeTruthy();
    expect(screen.getByText('3.1 · 12,5 ml · 1+200 → 1+250')).toBeTruthy();
    expect(screen.queryByText(/99/)).toBeNull();
    expect(api.history.get.find((call) => full(call.url) === RECENT_URL)?.params).toEqual({ taskId: 'enrobe' });
  });

  it('online only for now: offline, nothing leaves and it says so', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1')]);
    await open();
    await fireEvent.changeText(await screen.findByLabelText('Quantité réalisée, en ml'), '5');
    await act(async () => goOffline());
    expect(await screen.findByText(/ne se garde pas sur le téléphone/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Enregistrer la quantité'));
    expect(posts()).toEqual([]);
  });

  it('is closed to whoever does not record quantities on the worksite', async () => {
    await open(undefined, [Permission.WORKSITE_READ, Permission.CONTRACT_READ]);
    expect(await screen.findByText('Vous ne saisissez pas les quantités de ce chantier.')).toBeTruthy();
    expect(api.history.get.some((call) => full(call.url) === ITEMS_URL)).toBe(false);
  });

  it('speaks Arabic, the stretch kept as the site writes it', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1')]);
    await open(undefined, FOREMAN, 'ar');
    expect(await screen.findByText('المقرّر 100 ml · المنجز 40 ml · الباقي 60 ml')).toBeTruthy();
    expect(screen.getByText('المقرّر من النقطة 1+200 إلى النقطة 1+650')).toBeTruthy();
    expect(screen.getByText('تسجيل الكمية')).toBeTruthy();
  });
});

describe('from the progress of a task by its quantities', () => {
  const PLAN: IWorksitePlan = {
    tasks: [
      { id: 'enrobe', level: PlanNodeLevel.TASK, label: 'Enrobés', isControl: false, plannedStart: null, plannedEnd: null, progress: 30, progressFromQuantities: true, children: [] },
      { id: 'base', level: PlanNodeLevel.TASK, label: 'Couche de base', isControl: false, plannedStart: null, plannedEnd: null, progress: 10, children: [] },
    ],
  };

  it('opens the entry of that task — only where quantities are recorded', async () => {
    api.onGet(`${BASE}/worksites/rn7/plan`).reply(200, PLAN);
    await open(<ProgressScreen worksiteId="rn7" />);
    expect(await screen.findByText('Enrobés')).toBeTruthy();
    expect(screen.getAllByText('Saisir une quantité')).toHaveLength(1);
    await fireEvent.press(screen.getByText('Saisir une quantité'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/quantities', params: { worksite: 'rn7', task: 'enrobe', label: 'Enrobés' } });
  });

  it('is not offered to whoever does not record quantities', async () => {
    api.onGet(`${BASE}/worksites/rn7/plan`).reply(200, PLAN);
    await open(<ProgressScreen worksiteId="rn7" />, [Permission.WORKSITE_READ, Permission.PROGRESS_RECORD]);
    expect(await screen.findByText('Enrobés')).toBeTruthy();
    expect(screen.queryByText('Saisir une quantité')).toBeNull();
  });
});
