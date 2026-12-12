import AsyncStorage from '@react-native-async-storage/async-storage';
import { ExpensePaidFrom, ExpenseType, Locale, Permission, type IExpense, type IMyWorksite, type ISubcontract } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { Text } from 'react-native';
import { formatShortDay } from '@/features/journal/model/day';
import { MY_ACCESS_KEY } from '@/features/session/use-permission';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { translate } from '@/shared/i18n/i18n';
import { resumeWrites } from '@/shared/offline/outbox';
import { holdClock } from '@/test/clock';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { ExpenseQueueProvider, useExpenseQueue } from './offline/queue-provider';
import { readQueue } from './offline/storage';
import { DroppedExpensesBanner } from './ui/dropped-banner';
import { ExpenseScreen } from './ui/expense-screen';

let mockReady = true;
jest.mock('./contract-ready', () => ({
  get SUBCONTRACTS_READY() {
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
const recorder = (...more: Permission[]) => ({
  accesses: [
    { profileId: 'p1', profileName: 'Chef', permissions: [Permission.WORKSITE_READ, Permission.EXPENSE_RECORD, ...more], allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] },
    { profileId: 'p2', profileName: 'Lecture', permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: ['villa'] },
  ],
});
const EXPENSES_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/expenses`;
const recorded = (over: Partial<IExpense> = {}): IExpense => ({
  id: 'e1',
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
  type: ExpenseType.SUBCONTRACTING,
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
  api.onGet(`${BASE}/me/access`).reply(200, recorder(Permission.PURCHASE_READ));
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
function Outside() {
  const { expenses, sendOutsideContract } = useExpenseQueue();
  return <Text onPress={() => expenses.forEach((expense) => sendOutsideContract(expense.key))}>toutes hors contrat</Text>;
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
            <Outside />
          </I18nProvider>
        </ExpenseQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

async function fill(amount: string) {
  await fireEvent.changeText(await screen.findByLabelText('Montant'), amount);
  await fireEvent.press(screen.getByText('Sous-traitance'));
  await fireEvent.press(screen.getByText('De ma poche'));
}

const posted = () => api.history.post.filter((request) => request.url?.endsWith('/worksites/00000000-0000-4000-8000-0000000007a7/expenses')).map((request) => JSON.parse(request.data as string));


const SITE = '00000000-0000-4000-8000-0000000007a7';
const CONTRACTS_URL = `${BASE}/worksites/${SITE}/subcontracts`;
const C1 = '00000000-0000-4000-8000-0000000000c1';
const C2 = '00000000-0000-4000-8000-0000000000c2';
const contract = (id: string, label: string, over: Partial<ISubcontract> = {}): ISubcontract => ({ id, supplierId: 'sup-9', supplierName: 'Sotrapel', label, taskIds: ['task-9'], lastStatement: null, version: 1, ...over });
/** As the API sends it to whoever reads the budget: every amount. */
const PAINT = contract(C1, 'Peinture', { amount: 450_123_000, certified: 88_777_000, retention: 8_877_700, paid: 41_555_000, due: 38_344_300, lastStatement: { percent: 40, on: '2026-12-01', byLabel: 'Amel', amount: 88_777_000 } as ISubcontract['lastStatement'] });
const TILES = contract(C2, 'Carrelage');
const PAINT_NAME = '\u2068Peinture\u2069 · \u2068Sotrapel\u2069';
const TILES_NAME = '\u2068Carrelage\u2069 · \u2068Sotrapel\u2069';
const ASK = 'Choisissez le contrat payé, ou « Hors contrat ».';
const GONE = 'Ce contrat, ou ce chantier, ne vous est plus ouvert. Avant de recommencer, vérifiez avec le bureau que cette dépense n’est pas déjà enregistrée.';
const NO_LIST = /^Le contrat choisi n’est plus visible ici\. Si vous enregistrez ce paiement hors contrat/;
const LOST = /^Le contrat choisi n’est plus visible ici/;
const EFFECT = 'Ce paiement comptera dans le coût du chantier, en plus des contrats.';
const asked = () => api.history.get.filter((request) => request.url?.endsWith('/subcontracts'));
const submit = () => fireEvent.press(screen.getByText('Enregistrer la dépense'));
const access = async (...more: Permission[]) => {
  api.onGet(`${BASE}/me/access`).reply(200, recorder(...more));
  await act(() => queries.invalidateQueries({ queryKey: MY_ACCESS_KEY }));
};
const readAgain = () => act(() => queries.invalidateQueries({ queryKey: ['expenses', 'u1', 'contracts'] }));
const selected = (name: string) => screen.getByLabelText(name).props.accessibilityState.selected as boolean;

async function start(locale: string | null = null) {
  const view = await open(locale);
  await screen.findByText('RN7 nord');
  return view;
}

describe('the contract a « Sous-traitance » expense pays (docs/35 §5)', () => {
  beforeEach(() => {
    api.onGet(CONTRACTS_URL).reply(200, [PAINT, TILES]);
    api.onPost(EXPENSES_URL).reply(201, recorded());
  });

  it('closed: nothing shown, asked nor sent', async () => {
    mockReady = false;
    await start();
    await fill('12');
    expect(screen.queryByText('Contrat payé')).toBeNull();
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(asked()).toEqual([]);
    expect(posted()[0]).not.toHaveProperty('subcontractId');
  });

  it('asked for that kind only, nothing chosen ahead: not sent until it is said', async () => {
    await start();
    expect(asked()).toEqual([]);
    await fill('12');
    await screen.findByText(PAINT_NAME);
    expect([PAINT_NAME, TILES_NAME, 'Hors contrat'].map(selected)).toEqual([false, false, false]);
    await submit();
    expect(await screen.findByText(ASK)).toBeTruthy();
    expect(posted()).toEqual([]);
    await fireEvent.press(screen.getByText(PAINT_NAME));
    expect(screen.queryByText(ASK)).toBeNull();
    expect(screen.getByText(/rien n’est compté deux fois/)).toBeTruthy();
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ type: 'subcontracting', subcontractId: C1 });
  });

  it('« outside » is said with its effect, and sent without a contract', async () => {
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText('Hors contrat'));
    expect(screen.getByText(EFFECT)).toBeTruthy();
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).not.toHaveProperty('subcontractId');
  });

  it('no list, name nor amount is written to the phone, and no amount stays in memory: only the id, while it waits', async () => {
    api.onPost(EXPENSES_URL).networkError();
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText(PAINT_NAME));
    expect(JSON.stringify(queries.getQueryData(['expenses', 'u1', 'contracts', SITE]))).toBe(
      JSON.stringify([
        { id: C1, label: 'Peinture', supplierName: 'Sotrapel', stated: { percent: 40, on: '2026-12-01' } },
        { id: C2, label: 'Carrelage', supplierName: 'Sotrapel', stated: null },
      ]),
    );
    await submit();
    await screen.findByText(/gardée sur le téléphone/);
    const onPhone = await keptOnPhone();
    expect(onPhone).toContain(C1);
    expect(onPhone).not.toMatch(/Peinture|Carrelage|Sotrapel|sup-9|task-9/);
    expect(onPhone).not.toMatch(/(?<!\d)(?:450123000|88777000|8877700|41555000|38344300)(?!\d)/);
    expect(onPhone).not.toContain(C2);
    // Said on its row, not named.
    await fireEvent.press(screen.getByText('Saisir une autre dépense'));
    expect(await screen.findByText('Sur un contrat de sous-traitance.')).toBeTruthy();
    // The network back: the same key, the same contract.
    api.onPost(EXPENSES_URL).reply(201, recorded());
    const first = posted()[0];
    holdClock(new Date(Date.now() + 6_000));
    await networkBack();
    await waitFor(() => expect(posted().length).toBeGreaterThan(1));
    expect(posted().at(-1)).toEqual(first);
    expect(first).toMatchObject({ subcontractId: C1 });
  });

  it('a row outside any contract, or of another kind, does not say it is on one', async () => {
    api.onPost(EXPENSES_URL).networkError();
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText('Hors contrat'));
    await submit();
    await fireEvent.press(await screen.findByText('Saisir une autre dépense'));
    expect(await screen.findByText(/1 dépense pas encore envoyée/)).toBeTruthy();
    expect(screen.queryByText('Sur un contrat de sous-traitance.')).toBeNull();
  });

  it('without purchase:read: said, never asked, and sent outside', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, recorder());
    await start();
    await fill('12');
    expect(await screen.findByText(/^Vous ne voyez pas les contrats de ce chantier/)).toBeTruthy();
    expect(screen.queryByText('Hors contrat')).toBeNull();
    expect(screen.queryByText('Choisir « Hors contrat »')).toBeNull();
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(asked()).toEqual([]);
    expect(posted()[0]).not.toHaveProperty('subcontractId');
  });

  it('no contract there: said, and sent outside', async () => {
    api.onGet(CONTRACTS_URL).reply(200, []);
    await start();
    await fill('12');
    expect(await screen.findByText(/^Aucun contrat de sous-traitance sur ce chantier/)).toBeTruthy();
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).not.toHaveProperty('subcontractId');
  });

  it.each([
    ['without network', () => api.onGet(CONTRACTS_URL).networkError(), /^Pas de réseau : les contrats/],
    ['in error', () => api.onGet(CONTRACTS_URL).reply(500), 'Impossible de charger les contrats du chantier.'],
  ] as const)('the list not read, %s: wait if it pays a contract, then « outside » possible, not chosen ahead', async (_why, fail, words) => {
    fail();
    await start();
    await fill('12');
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.getByText(/^Si ce paiement règle un contrat, attendez d’avoir la liste/)).toBeTruthy();
    await submit();
    expect(await screen.findByText(ASK)).toBeTruthy();
    expect(posted()).toEqual([]);
    await fireEvent.press(screen.getByText('Hors contrat'));
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).not.toHaveProperty('subcontractId');
  });

  it('« outside » chosen without the list, then the list read: asked again', async () => {
    api.onGet(CONTRACTS_URL).networkError();
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText('Hors contrat'));
    api.onGet(CONTRACTS_URL).reply(200, [PAINT]);
    await fireEvent.press(screen.getByText('Réessayer'));
    await screen.findByText(PAINT_NAME);
    expect(selected('Hors contrat')).toBe(false);
    await submit();
    expect(await screen.findByText(ASK)).toBeTruthy();
    expect(posted()).toEqual([]);
  });

  it('the network back: the list is read by itself', async () => {
    api.onGet(CONTRACTS_URL).networkError();
    await start();
    await fill('12');
    await screen.findByText(/^Pas de réseau : les contrats/);
    api.onGet(CONTRACTS_URL).reply(200, [PAINT]);
    await networkBack();
    expect(await screen.findByText(PAINT_NAME)).toBeTruthy();
  });

  it('the one chosen is gone from the list read again: held however often it is pressed, until another is chosen', async () => {
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText(PAINT_NAME));
    api.onGet(CONTRACTS_URL).reply(200, [TILES]);
    await readAgain();
    await waitFor(() => expect(screen.queryByText(PAINT_NAME)).toBeNull());
    expect(screen.getAllByText(LOST)).toHaveLength(1);
    expect(screen.queryByText(NO_LIST)).toBeNull();
    await submit();
    await submit();
    // Said again by the button.
    expect(screen.getAllByText(LOST)).toHaveLength(2);
    expect(screen.queryByText(ASK)).toBeNull();
    expect(posted()).toEqual([]);
    await fireEvent.press(screen.getByText(TILES_NAME));
    expect(screen.queryByText(LOST)).toBeNull();
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ subcontractId: C2 });
  });

  it.each([
    ['the right taken away', () => access(), /^Vous ne voyez pas les contrats/],
    ['the list refused', async () => {
      api.onGet(CONTRACTS_URL).reply(403);
      await readAgain();
    }, /^Vous ne voyez pas les contrats/],
    ['the last contract gone', async () => {
      api.onGet(CONTRACTS_URL).reply(200, []);
      await readAgain();
    }, /^Aucun contrat de sous-traitance/],
  ] as const)('one chosen, then %s: nothing of them left, and a double press never detaches it — « outside » is a gesture of its own', async (_why, lose, words) => {
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText(PAINT_NAME));
    await lose();
    expect(await screen.findByText(LOST)).toBeTruthy();
    expect(screen.queryByText(PAINT_NAME)).toBeNull();
    // Not « it will go outside »: it does not go.
    expect(screen.queryByText(words)).toBeNull();
    expect(JSON.stringify(queries.getQueryData(['expenses', 'u1', 'contracts', SITE]) ?? null)).not.toContain('Peinture');
    const button = screen.getByText('Enregistrer la dépense');
    await act(async () => {
      void fireEvent.press(button);
      void fireEvent.press(button);
    });
    await submit();
    expect(posted()).toEqual([]);
    expect((await readQueue('u1')).queue).toEqual([]);
    expect(screen.getAllByText(NO_LIST)).toHaveLength(2);
    await fireEvent.press(screen.getByText('Choisir « Hors contrat »'));
    expect(screen.queryByText(NO_LIST)).toBeNull();
    expect(screen.getByText(words)).toBeTruthy();
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).not.toHaveProperty('subcontractId');
  });

  it.each([
    ['the last contract gone', () => api.onGet(CONTRACTS_URL).reply(200, []), () => api.onGet(CONTRACTS_URL).reply(200, [PAINT])],
    ['the list refused', () => api.onGet(CONTRACTS_URL).reply(403), () => api.onGet(CONTRACTS_URL).reply(200, [PAINT])],
  ] as const)('%s, « outside » chosen, then a list read before it is sent: asked again', async (_why, lose, back) => {
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText(PAINT_NAME));
    lose();
    await readAgain();
    await fireEvent.press(await screen.findByText('Choisir « Hors contrat »'));
    back();
    await readAgain();
    await screen.findByText(PAINT_NAME);
    expect(selected('Hors contrat')).toBe(false);
    await submit();
    expect(await screen.findByText(ASK)).toBeTruthy();
    expect(posted()).toEqual([]);
    // Said with the contracts in sight, it holds.
    await fireEvent.press(screen.getByText('Hors contrat'));
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).not.toHaveProperty('subcontractId');
  });

  it('the list answering after the right is taken away: nothing of it comes back', async () => {
    let answer = () => {};
    api.onGet(CONTRACTS_URL).reply(() => new Promise((resolve) => (answer = () => resolve([200, [PAINT, TILES]]))));
    await start();
    await fill('12');
    await waitFor(() => expect(asked()).toHaveLength(1));
    await access();
    expect(await screen.findByText(/^Vous ne voyez pas les contrats/)).toBeTruthy();
    await act(async () => {
      answer();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByText(/^Vous ne voyez pas les contrats/)).toBeTruthy();
    expect(screen.queryByText(PAINT_NAME)).toBeNull();
    expect(JSON.stringify(queries.getQueryCache().getAll().map((one) => one.state.data ?? null))).not.toContain('Peinture');
  });

  it('another kind, then back: to be said again', async () => {
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText(PAINT_NAME));
    await fireEvent.press(screen.getByText('Matériaux'));
    expect(screen.queryByText('Contrat payé')).toBeNull();
    await fireEvent.press(screen.getByText('Sous-traitance'));
    expect(selected(PAINT_NAME)).toBe(false);
  });

  it('another worksite: what was said of the first is not said of it', async () => {
    const both = recorder(Permission.PURCHASE_READ);
    both.accesses[0]!.worksiteIds.push('villa');
    api.onGet(`${BASE}/me/access`).reply(200, both);
    api.onGet(`${BASE}/worksites/villa/subcontracts`).reply(200, [TILES]);
    await start();
    await fireEvent.press(screen.getByText('RN7 nord'));
    await fill('12');
    await fireEvent.press(await screen.findByText('Hors contrat'));
    await fireEvent.press(screen.getByText('Villa Gammarth'));
    expect(await screen.findByText(TILES_NAME)).toBeTruthy();
    expect(selected('Hors contrat')).toBe(false);
    await submit();
    expect(await screen.findByText(ASK)).toBeTruthy();
    expect(posted()).toEqual([]);
  });

  it('the rights being read again: the list waits for them', async () => {
    await start();
    let answer = () => {};
    api.onGet(`${BASE}/me/access`).reply(() => new Promise((resolve) => (answer = () => resolve([200, recorder()]))));
    await act(async () => void queries.invalidateQueries({ queryKey: MY_ACCESS_KEY }));
    await fill('12');
    expect(screen.getByText('La liste des contrats se charge…')).toBeTruthy();
    await act(async () => answer());
    expect(await screen.findByText(/^Vous ne voyez pas les contrats/)).toBeTruthy();
    expect(asked()).toEqual([]);
  });

  it('one chosen, the list being read anew: to be said, not told it is gone', async () => {
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText(PAINT_NAME));
    await access();
    await screen.findByText(LOST);
    api.onGet(CONTRACTS_URL).reply(() => new Promise(() => {}));
    await access(Permission.PURCHASE_READ);
    await screen.findByText('La liste des contrats se charge…');
    await submit();
    expect(await screen.findByText(ASK)).toBeTruthy();
    expect(screen.queryByText(LOST)).toBeNull();
    expect(posted()).toEqual([]);
  });

  it('two stated alike, on two days: told apart by the day', async () => {
    const stated = (on: string) => ({ lastStatement: { percent: 40, on, byLabel: null } });
    api.onGet(CONTRACTS_URL).reply(200, [contract(C1, 'Peinture', stated('2026-12-01')), contract(C2, 'Peinture', stated('2026-12-08'))]);
    await start();
    await fill('12');
    expect(await screen.findAllByText(/constaté à 40 % le/)).toHaveLength(2);
    expect(screen.queryByText(/se lisent pareil/)).toBeNull();
  });

  it('two stated the same day: told apart by the percent', async () => {
    const stated = (percent: number) => ({ lastStatement: { percent, on: '2026-12-01', byLabel: null } });
    api.onGet(CONTRACTS_URL).reply(200, [contract(C1, 'Peinture', stated(40)), contract(C2, 'Peinture', stated(60))]);
    await start();
    await fill('12');
    expect(await screen.findByText(/constaté à 40 % le 1 déc/)).toBeTruthy();
    expect(screen.getByText(/constaté à 60 % le 1 déc/)).toBeTruthy();
  });

  it('two of the same name: told apart by the percent stated, never by an amount', async () => {
    api.onGet(CONTRACTS_URL).reply(200, [PAINT, contract(C2, ' peinture', { amount: 99_000_000 })]);
    await start();
    await fill('12');
    expect((await screen.findByText(/constaté à 40 % le/)).props.children).toBe(`${PAINT_NAME} · constaté à 40 % le ${formatShortDay('2026-12-01', Locale.FRENCH)}`);
    await fireEvent.press(screen.getByText(/ · rien de constaté$/));
    await submit();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ subcontractId: C2 });
  });

  it('nothing tells them apart: said, and none can be picked — the others can', async () => {
    api.onGet(CONTRACTS_URL).reply(200, [contract(C1, 'Peinture'), contract(C2, 'Peinture'), contract('00000000-0000-4000-8000-0000000000c3', 'Carrelage')]);
    await start();
    await fill('12');
    expect(await screen.findAllByText(/plusieurs contrats se lisent pareil/)).toHaveLength(1);
    expect(screen.queryByLabelText(PAINT_NAME)).toBeNull();
    expect(screen.getByLabelText(TILES_NAME)).toBeTruthy();
    expect(screen.getByLabelText('Hors contrat')).toBeTruthy();
  });

  it('refused for its contract: said, never sent outside by itself — the effect read first, then under the same key', async () => {
    api.onPost(EXPENSES_URL).reply(404, { message: 'nope' });
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText(PAINT_NAME));
    await submit();
    expect(await screen.findByText(GONE)).toBeTruthy();
    await fireEvent.press(screen.getByText('Saisir une autre dépense'));
    await networkBack();
    expect(posted()).toHaveLength(1);
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await fireEvent.press(await screen.findByText('Envoyer hors contrat'));
    expect(screen.getByText(EFFECT)).toBeTruthy();
    await fireEvent.press(screen.getByText('Pas maintenant'));
    expect(screen.queryByText(EFFECT)).toBeNull();
    expect(posted()).toHaveLength(1);
    await fireEvent.press(screen.getByText('Envoyer hors contrat'));
    await fireEvent.press(screen.getByText('Envoyer hors contrat'));
    await waitFor(() => expect(posted()).toHaveLength(2));
    const [{ subcontractId, ...first }, second] = posted();
    expect(subcontractId).toBe(C1);
    expect(second).toEqual(first);
    await waitFor(async () => expect((await readQueue('u1')).queue).toEqual([]));
  });

  it('one still waiting for an answer keeps its contract, whoever asks', async () => {
    api.onPost(EXPENSES_URL).networkError();
    await start();
    await fill('12');
    await fireEvent.press(await screen.findByText(PAINT_NAME));
    await submit();
    await screen.findByText(/gardée sur le téléphone/);
    await fireEvent.press(screen.getByText('toutes hors contrat'));
    expect(await keptOnPhone()).toContain(C1);
  });

  it('in Arabic, the web’s words', async () => {
    const ar = (key: string) => translate(Locale.ARABIC, `expense.${key}`);
    expect(ar('contract')).toBe('العقد اللي تخلّص فيه');
    expect(ar('outside')).toBe('خارج العقود');
    expect(ar('contractGone')).toBe('العقد اللي اخترتو ما عادش يبان هنا: حتى شي ما تبعث. اختار واحد آخر، ولا «خارج العقود».');
    expect(ar('chooseOutside')).toBe('اختار «خارج العقود»');
    expect(ar('contractsWait')).toMatch(/^كان هو خلاص متاع عقد، استنّى/);
  });
});
