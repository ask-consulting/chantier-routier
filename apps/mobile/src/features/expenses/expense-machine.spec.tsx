import AsyncStorage from '@react-native-async-storage/async-storage';
import { ExpensePaidFrom, ExpenseType, Permission, type IExpense, type IMyWorksite } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { Text } from 'react-native';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resumeWrites } from '@/shared/offline/outbox';
import { holdClock } from '@/test/clock';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { dayOf } from '@/shared/lib/site-day';
import { ExpenseQueueProvider, useExpenseQueue } from './offline/queue-provider';
import { readQueue } from './offline/storage';
import { DroppedExpensesBanner } from './ui/dropped-banner';
import { ExpenseScreen } from './ui/expense-screen';

let mockReady = true;
jest.mock('./ready', () => ({
  get EXPENSE_EQUIPMENT_READY() {
    return mockReady;
  },
}));
jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
let mockKeys = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-${String((mockKeys += 1)).padStart(12, '0')}` }));
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };
const worksite = (id: string, name: string): IMyWorksite => ({
  id,
  code: id.toUpperCase(),
  name,
  client: null,
  plannedStartDate: null,
  plannedEndDate: null,
  health: 'ok',
  progress: 0,
  plannedProgress: 0,
  delayDays: 0,
  phases: [],
  nextSteps: [],
  memberCount: 3,
});
/** Records expenses on 00000000-0000-4000-8000-0000000007a7; on villa, only reads the worksite. */
const RECORDER = {
  accesses: [
    { profileId: 'p1', profileName: 'Chef', permissions: [Permission.WORKSITE_READ, Permission.EXPENSE_RECORD, Permission.FILE_UPLOAD], allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] },
    { profileId: 'p2', profileName: 'Lecture', permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: ['villa'] },
  ],
};
const EXPENSES_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/expenses`;
const recorded = (over: Partial<IExpense> = {}): IExpense => ({
  id: 'e1',
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
  type: ExpenseType.FUEL,
  amount: 12_500,
  spentOn: '2026-12-06',
  label: null,
  supplier: null,
  paidFrom: ExpensePaidFrom.OWN_POCKET,
  taskId: null,
  taskLabel: null,
  hasReceipt: false,
  recordedById: 'u1',
  recordedByLabel: 'Amel Ben Salah',
  cancelledAt: null,
  cancelledByLabel: null,
  cancelReason: null,
  createdAt: '2026-12-06T08:00:00Z',
  ...over,
});

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  mockKeys = 0;
  mockReady = true;
  await AsyncStorage.clear();
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/me/access`).reply(200, RECORDER);
  api.onGet(`${BASE}/my-worksites`).reply(200, [worksite('villa', 'Villa Gammarth'), worksite('00000000-0000-4000-8000-0000000007a7', 'RN7 nord')]);
  api.onGet(`${EXPENSES_URL}/mine`).reply(200, []);
});
afterEach(() => {
  jest.useRealTimers();
  resumeWrites();
  api.restore();
  renewals.restore();
});
async function networkBack() {
  await act(async () => goOffline());
  await act(async () => goOnline());
}
const keptOnPhone = async () => JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));

let queries: QueryClient;
/** Asks it of every row, whatever its state: the screen offers it on the right ones only. */
function WithoutMachine() {
  const { expenses, sendWithoutMachine } = useExpenseQueue();
  return <Text onPress={() => expenses.forEach((expense) => sendWithoutMachine(expense.key))}>toutes sans engin</Text>;
}
async function open(locale: string | null = null) {
  queries = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <ExpenseQueueProvider>
          <I18nProvider accountLocale={locale} known>
            <DroppedExpensesBanner />
            <ExpenseScreen />
            <WithoutMachine />
          </I18nProvider>
        </ExpenseQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

async function fill(amount: string) {
  await fireEvent.changeText(await screen.findByLabelText('Montant'), amount);
  await fireEvent.press(screen.getByText('Carburant'));
  await fireEvent.press(screen.getByText('De ma poche'));
}

const posted = () => api.history.post.filter((request) => request.url?.endsWith('/worksites/00000000-0000-4000-8000-0000000007a7/expenses')).map((request) => JSON.parse(request.data as string));


const SITE = '00000000-0000-4000-8000-0000000007a7';
const GRADER = { id: '00000000-0000-4000-8000-0000000000b1', designation: 'Niveleuse', fleetNumber: 'NIV-2' };
const ROLLER = { id: '00000000-0000-4000-8000-0000000000b2', designation: 'Compacteur', fleetNumber: null };
const MACHINES_URL = `${EXPENSES_URL}/equipment`;
/** The days asked, in order. */
const asked = () => api.history.get.filter((request) => request.url?.endsWith('/expenses/equipment')).map((request) => (request.params as { on: string }).on);
const submit = () => fireEvent.press(screen.getByText('Enregistrer la dépense'));
const today = () => dayOf(new Date(), 0);
const yesterday = () => dayOf(new Date(), 1);

async function start(locale: string | null = null) {
  const view = await open(locale);
  await screen.findByText('RN7 nord');
  return view;
}

describe('the machine a fuel or repair expense pays (docs/30 §12.4)', () => {
  it('closed: nothing shown, asked nor sent', async () => {
    mockReady = false;
    api.onGet(MACHINES_URL).reply(200, [GRADER]);
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await start();
    await fill('12');
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(asked()).toEqual([]);
    expect(posted()[0]).not.toHaveProperty('equipmentId');
  });

  it('offers those of that day and sends the one chosen — names only kept on the phone', async () => {
    api.onGet(MACHINES_URL).reply(200, [{ ...GRADER, dailyRate: 450_123 }, ROLLER]);
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await start();
    expect(asked()).toEqual([]);
    await fill('12');
    await fireEvent.press(await screen.findByText('Niveleuse · NIV-2'));
    expect(screen.getByText('Compacteur')).toBeTruthy();
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    // This day's only — read again once recorded, with the rest of the expenses.
    expect(new Set(asked())).toEqual(new Set([today()]));
    expect(posted()[0]).toMatchObject({ type: 'fuel', spentOn: today(), equipmentId: GRADER.id });
    const onPhone = await keptOnPhone();
    expect(onPhone).toContain('NIV-2');
    expect(onPhone).not.toMatch(/(?<!\d)(?:450123)(?!\d)/);
  });

  it('is optional: none chosen, or taken back, no field is sent', async () => {
    api.onGet(MACHINES_URL).reply(200, [GRADER]);
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText('Niveleuse · NIV-2'));
    await fireEvent.press(screen.getByText('Aucun en particulier'));
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).not.toHaveProperty('equipmentId');
  });

  it('is not asked for another kind', async () => {
    api.onGet(MACHINES_URL).reply(200, [GRADER]);
    await start();
    await fireEvent.press(screen.getByText('Location'));
    expect(screen.queryByText('Engin (facultatif)')).toBeNull();
    expect(asked()).toEqual([]);
  });

  it.each([
    ['another kind', async () => void (await fireEvent.press(screen.getByText('Réparation')))],
    ['another day and back', async () => {
      await fireEvent.press(screen.getByText('Hier'));
      await waitFor(() => expect(asked()).toEqual([today(), yesterday()]));
      await fireEvent.press(screen.getByText('Aujourd’hui'));
    }],
  ])('%s empties the choice', async (_what, change) => {
    api.onGet(MACHINES_URL).reply(200, [GRADER]);
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText('Niveleuse · NIV-2'));
    await change();
    await screen.findByText('Niveleuse · NIV-2');
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).not.toHaveProperty('equipmentId');
  });

  it('another worksite empties it too', async () => {
    const OTHER = '00000000-0000-4000-8000-0000000007a8';
    api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ ...RECORDER.accesses[0], worksiteIds: [SITE, OTHER] }] });
    api.onGet(`${BASE}/my-worksites`).reply(200, [worksite(SITE, 'RN7 nord'), worksite(OTHER, 'Pont de Béja')]);
    // The same machine, on both that day.
    api.onGet(MACHINES_URL).reply(200, [GRADER]);
    api.onGet(`${BASE}/worksites/${OTHER}/expenses/equipment`).reply(200, [GRADER]);
    api.onGet(`${BASE}/worksites/${OTHER}/expenses/mine`).reply(200, []);
    api.onPost(`${BASE}/worksites/${OTHER}/expenses`).reply(201, recorded());
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText('Niveleuse · NIV-2'));
    await fireEvent.press(screen.getByText('Pont de Béja'));
    await waitFor(() => expect(asked()).toHaveLength(2));
    await screen.findByText('Niveleuse · NIV-2');
    await submit();
    await waitFor(() => expect(api.history.post.filter((request) => request.url?.endsWith('/expenses'))).toHaveLength(1));
    expect(JSON.parse(api.history.post.find((request) => request.url?.endsWith('/expenses'))!.data as string)).not.toHaveProperty('equipmentId');
  });

  it('midnight gone by since it was chosen: asks again, sends nothing for the other day', async () => {
    api.onGet(MACHINES_URL).reply(200, [GRADER]);
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText('Niveleuse · NIV-2'));
    holdClock(new Date(Date.now() + 86_400_000));
    await submit();
    expect(await screen.findByText('Le jour a changé : choisissez l’engin de nouveau, ou aucun.')).toBeTruthy();
    expect(posted()).toHaveLength(0);
    // Read again for the new day, chosen again: it goes.
    await fireEvent.press(await screen.findByText('Niveleuse · NIV-2'));
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ spentOn: today(), equipmentId: GRADER.id });
  });

  it('midnight gone by and the screen drawn again: none is chosen for the new day, though it is there too', async () => {
    api.onGet(MACHINES_URL).reply(200, [GRADER]);
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText('Niveleuse · NIV-2'));
    holdClock(new Date(Date.now() + 86_400_000));
    await fireEvent.changeText(screen.getByLabelText('Montant'), '13');
    await waitFor(() => expect(new Set(asked()).size).toBe(2));
    await screen.findByText('Niveleuse · NIV-2');
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ spentOn: today(), amount: 13_000 });
    expect(posted()[0]).not.toHaveProperty('equipmentId');
  });

  it('gone from the list read again: chosen no more', async () => {
    api.onGet(MACHINES_URL).replyOnce(200, [GRADER, ROLLER]).onGet(MACHINES_URL).reply(200, [ROLLER]);
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText('Niveleuse · NIV-2'));
    await act(async () => void (await queries.refetchQueries({ queryKey: ['expenses', 'u1', 'machines', SITE] })));
    await waitFor(() => expect(screen.queryByText('Niveleuse · NIV-2')).toBeNull());
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).not.toHaveProperty('equipmentId');
  });

  it('says there was none that day, and the expense goes', async () => {
    api.onGet(MACHINES_URL).reply(200, []);
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await start();
    await fill('12');
    expect(await screen.findByText('Aucun engin affecté à ce chantier ce jour-là.')).toBeTruthy();
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
  });

  it('says they could not be read, reads them again, and never holds the expense', async () => {
    api.onGet(MACHINES_URL).replyOnce(500).onGet(MACHINES_URL).reply(200, [GRADER]);
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await start();
    await fill('12');
    expect(await screen.findByText(/Les engins du chantier n’ont pas pu être lus/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText('Niveleuse · NIV-2')).toBeTruthy();
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
  });

  it('without network, picks from that day’s list read before, and sends it once the network is back', async () => {
    api.onGet(MACHINES_URL).reply(200, [GRADER]);
    api.onPost(EXPENSES_URL).reply(201, recorded());
    const first = await start();
    await fill('12');
    await screen.findByText('Niveleuse · NIV-2');
    await first.unmount();

    api.onGet(MACHINES_URL).networkError();
    await start();
    await act(async () => goOffline());
    await fill('12');
    expect(await screen.findByText(/Hors réseau : engins lus le/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Niveleuse · NIV-2'));
    await submit();
    expect(await screen.findByText(/gardée sur le téléphone : Carburant/)).toBeTruthy();
    expect(posted()).toHaveLength(0);
    await act(async () => goOnline());
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ equipmentId: GRADER.id });
  });

  it('refused for its machine: said on its row, sent without it only when the person says so — all else as entered', async () => {
    api.onGet(MACHINES_URL).reply(200, [GRADER]);
    api.onPost(EXPENSES_URL).replyOnce(400, { message: 'x', errors: [{ field: 'equipmentId', code: 'expenses.errors.invalid', message: 'x' }] }).onPost(EXPENSES_URL).reply(201, recorded());
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText('Niveleuse · NIV-2'));
    await submit();
    expect(await screen.findByText(/Cet engin n’est pas affecté à ce chantier ce jour-là/)).toBeTruthy();
    await networkBack();
    expect(posted()).toHaveLength(1);

    await fireEvent.press(screen.getByText('Saisir une autre dépense'));
    await fireEvent.press(await screen.findByText('Envoyer sans engin'));
    await waitFor(() => expect(posted()).toHaveLength(2));
    const { equipmentId, ...rest } = posted()[0];
    expect(equipmentId).toBe(GRADER.id);
    expect(posted()[1]).toEqual(rest);
    await waitFor(() => expect(screen.queryByText('Envoyer sans engin')).toBeNull());
  });

  it.each([
    ['refused for another reason', () => api.onPost(EXPENSES_URL).reply(400, { message: 'x', errors: [{ field: 'amount', code: 'expenses.errors.invalid', message: 'x' }] })],
    ['not refused, waiting for the network', () => api.onPost(EXPENSES_URL).networkError()],
  ])('one %s keeps its machine, even asked to go without', async (_what, answers) => {
    api.onGet(MACHINES_URL).reply(200, [GRADER]);
    answers();
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText('Niveleuse · NIV-2'));
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    const kept = async () => (await readQueue('u1')).queue;
    await waitFor(async () => expect((await kept())[0]).toMatchObject({ equipmentId: GRADER.id }));
    const before = await kept();
    await fireEvent.press(screen.getByText('toutes sans engin'));
    await act(async () => undefined);
    expect(await kept()).toEqual(before);
    expect(posted()).toHaveLength(1);
  });

  it('another expense starts with none', async () => {
    api.onGet(MACHINES_URL).reply(200, [GRADER]);
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText('Niveleuse · NIV-2'));
    await submit();
    await fireEvent.press(await screen.findByText('Saisir une autre dépense'));
    await fill('13');
    await screen.findByText('Niveleuse · NIV-2');
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted()[1]).not.toHaveProperty('equipmentId');
  });

  it('is named in the last expenses, when the API says it', async () => {
    api.onGet(`${EXPENSES_URL}/mine`).reply(200, [recorded({ equipmentLabel: 'Niveleuse · NIV-2' }), recorded({ id: 'e2' })]);
    await start();
    expect(await screen.findAllByText('\u2068Niveleuse · NIV-2\u2069')).toHaveLength(1);
  });

  it('speaks Arabic', async () => {
    api.onGet(MACHINES_URL).reply(200, [GRADER]);
    await start('ar');
    await fireEvent.press(await screen.findByText('المحروقات'));
    expect(await screen.findByText('حتى وحدة بالذات')).toBeTruthy();
    expect(screen.getByText('الماكينة (موش لازم)')).toBeTruthy();
  });
});
