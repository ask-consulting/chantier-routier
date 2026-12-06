import AsyncStorage from '@react-native-async-storage/async-storage';
import { ExpensePaidFrom, ExpenseType, Permission, type IExpense, type IMyWorksite } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { files } from '@/test/file-system';
import { manipulator, picked, resetMocks, router } from '@/test/mocks';
import { resumeWrites, stopWrites } from '@/shared/offline/outbox';
import { dayOf, expenseAmountOf } from './model/expense';
import { ExpenseScreen } from './ui/expense-screen';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
let mockKeys = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `key-${(mockKeys += 1)}` }));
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
/** Records expenses on rn7; on villa, only reads the worksite. */
const RECORDER = {
  accesses: [
    { profileId: 'p1', profileName: 'Chef', permissions: [Permission.WORKSITE_READ, Permission.EXPENSE_RECORD, Permission.FILE_UPLOAD], allWorksites: false, worksiteIds: ['rn7'] },
    { profileId: 'p2', profileName: 'Lecture', permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: ['villa'] },
  ],
};
const EXPENSES_URL = `${BASE}/worksites/rn7/expenses`;
const recorded = (over: Partial<IExpense> = {}): IExpense => ({
  id: 'e1',
  worksiteId: 'rn7',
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
  await AsyncStorage.clear();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/me/access`).reply(200, RECORDER);
  api.onGet(`${BASE}/my-worksites`).reply(200, [worksite('villa', 'Villa Gammarth'), worksite('rn7', 'RN7 nord')]);
  api.onGet(`${EXPENSES_URL}/mine`).reply(200, []);
});
afterEach(() => {
  resumeWrites();
  api.restore();
  renewals.restore();
});

let queries: QueryClient;
async function open(locale: string | null = null) {
  queries = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          <ExpenseScreen />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

async function fill(amount: string) {
  await fireEvent.changeText(await screen.findByLabelText('Montant'), amount);
  await fireEvent.press(screen.getByText('Carburant'));
  await fireEvent.press(screen.getByText('De ma poche'));
}

const posted = () => api.history.post.filter((request) => request.url?.endsWith('/worksites/rn7/expenses')).map((request) => JSON.parse(request.data as string));

describe('the amount, as written in Tunisia', () => {
  it.each([
    ['12', 12_000],
    ['12,5', 12_500],
    ['12,500', 12_500],
    ['12.5', 12_500],
    ['0,250', 250],
    [' 350 ', 350_000],
  ])('reads %s as %i millimes', (input, millimes) => {
    expect(expenseAmountOf(input)).toBe(millimes);
  });

  it.each(['1 234', '1.234,5', '12,5001', '0', '0,000', '-5', '12,', ',5', 'abc', '', '1000001'])('refuses « %s »', (input) => {
    expect(expenseAmountOf(input)).toBeNull();
  });

  it('counts the day on the site’s clock, not the phone’s', () => {
    const lateEvening = new Date('2026-12-06T22:30:00Z'); // 23:30 in Tunis
    expect(dayOf(lateEvening, 0)).toBe('2026-12-06');
    expect(dayOf(lateEvening, 1)).toBe('2026-12-05');
    expect(dayOf(new Date('2026-12-06T23:30:00Z'), 0)).toBe('2026-12-07');
  });
});

describe('an expense, online', () => {
  it('offers only the worksites where the person records expenses', async () => {
    await open();
    expect(await screen.findByText('RN7 nord')).toBeTruthy();
    expect(screen.queryByText('Villa Gammarth')).toBeNull();
  });

  it('reads the amount back before it is sent', async () => {
    await open();
    await fireEvent.changeText(await screen.findByLabelText('Montant'), '12,500');
    expect(screen.getByText('Montant reconnu : 12,500 DT')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Montant'), '1 234');
    expect(screen.queryByText(/Montant reconnu/)).toBeNull();
  });

  it('asks for the amount, then what for — and sends nothing until both are there', async () => {
    await open();
    await screen.findByText('RN7 nord');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    expect(screen.getByText(/Indiquez un montant valide/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Montant'), '12,5');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    expect(screen.getByText('Choisissez à quoi correspond la dépense.')).toBeTruthy();
    expect(posted()).toHaveLength(0);
  });

  it('records it in millimes, with its key, and says so', async () => {
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await open();
    await screen.findByText('RN7 nord');
    await fill('12,5');
    await fireEvent.press(screen.getByText('Hier'));
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));

    expect(await screen.findByText('Dépense de 12,500 DT enregistrée : Carburant.')).toBeTruthy();
    expect(posted()).toEqual([
      { clientId: 'key-1', type: 'fuel', amount: 12_500, spentOn: dayOf(new Date(), 1), label: null, supplier: null, paidFrom: 'own_pocket', receiptFileId: null },
    ]);
    await fireEvent.press(screen.getByText('Retour'));
    expect(router.back).toHaveBeenCalled();
  });

  it('sends a retry under the same key, and the receipt once', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg', width: 3000, height: 4000 }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    api.onPost(`${BASE}/worksites/rn7/files`).reply(201, { id: 'f1' });
    api.onPost(EXPENSES_URL).replyOnce(500, {}).onPost(EXPENSES_URL).reply(201, recorded({ hasReceipt: true }));
    await open();
    await screen.findByText('RN7 nord');
    await fill('40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');

    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    expect(await screen.findByText('La dépense n’a pas été enregistrée. Réessayez.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await screen.findByText(/enregistrée : Carburant/);

    expect(posted().map((body) => [body.clientId, body.receiptFileId])).toEqual([
      ['key-1', 'f1'],
      ['key-1', 'f1'],
    ]);
    expect(api.history.post.filter((request) => request.url?.endsWith('/files'))).toHaveLength(1);
  });

  it('leaves no photo on the phone: the camera’s original once prepared, the one replaced, the one sent', async () => {
    api.onPost(`${BASE}/worksites/rn7/files`).reply(201, { id: 'f1' });
    api.onPost(EXPENSES_URL).reply(201, recorded({ hasReceipt: true }));
    await open();
    await screen.findByText('RN7 nord');
    await fill('40');

    picked.photos = [{ uri: 'file:///camera/a.jpg', name: 'a.jpg' }];
    files.set('file:///camera/a.jpg', { modificationTime: 0 });
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');
    expect([...files.keys()]).toEqual(['file:///camera/a.jpg.jpeg']);

    picked.photos = [{ uri: 'file:///camera/b.jpg', name: 'b.jpg' }];
    files.set('file:///camera/b.jpg', { modificationTime: 0 });
    await fireEvent.press(screen.getByText('Refaire'));
    await waitFor(() => expect([...files.keys()]).toEqual(['file:///camera/b.jpg.jpeg']));

    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await screen.findByText(/enregistrée : Carburant/);
    expect([...files.keys()]).toEqual([]);
  });

  it.each([
    [403, {}, 'Vous ne pouvez pas saisir de dépense sur ce chantier.'],
    [409, { message: 'x', errors: [{ field: 'clientId', code: 'expenses.errors.clientIdTaken' }] }, 'Cette saisie a déjà servi pour une autre dépense. Recommencez pour l’envoyer comme une nouvelle.'],
    [400, { message: 'x', errors: [{ field: 'spentOn', code: 'form.errors.invalid' }] }, 'La date de la dépense n’est pas acceptée.'],
  ])('a %i has its own words', async (status, body, words) => {
    api.onPost(EXPENSES_URL).reply(status, body);
    await open();
    await screen.findByText('RN7 nord');
    await fill('40');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    expect(await screen.findByText(words)).toBeTruthy();
  });

  it('says no network, and keeps nothing of the amount on the phone', async () => {
    api.onPost(EXPENSES_URL).networkError();
    await open();
    await screen.findByText('RN7 nord');
    await fill('12,5');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    expect(await screen.findByText(/Pas de réseau : la dépense n’est pas enregistrée/)).toBeTruthy();
    const kept = JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys())) + JSON.stringify([...mockStore]);
    expect(kept).not.toMatch(/12500|12,5|fuel/);
  });

  it('sends nothing more once the account is being left: a switch while the receipt goes up', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg' }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    let answer: (value: [number, object]) => void = () => undefined;
    api.onPost(`${BASE}/worksites/rn7/files`).reply(() => new Promise((resolve) => (answer = resolve)));
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await open();
    await screen.findByText('RN7 nord');
    await fill('40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await waitFor(() => expect(api.history.post.some((request) => request.url?.endsWith('/files'))).toBe(true));

    await act(async () => {
      stopWrites();
      answer([201, { id: 'f1' }]);
    });
    // Stopped — the receipt's request cancelled with it — and said as not recorded.
    await screen.findByText(/n’est pas enregistrée|n’a pas été enregistrée/);
    expect(posted()).toHaveLength(0);
  });

  it('keeps the worksite once a send was tried: another worksite is another entry, under a new key', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ ...RECORDER.accesses[0], worksiteIds: ['rn7', 'villa'] }] });
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg' }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    api.onPost(`${BASE}/worksites/rn7/files`).reply(201, { id: 'f-rn7' });
    api.onPost(EXPENSES_URL).networkError();
    api.onPost(`${BASE}/worksites/villa/files`).reply(201, { id: 'f-villa' });
    api.onPost(`${BASE}/worksites/villa/expenses`).reply(201, recorded({ worksiteId: 'villa' }));
    await open();
    await fireEvent.press(await screen.findByText('RN7 nord'));
    await fill('40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await screen.findByText(/Pas de réseau/);
    // Perhaps recorded already: no other worksite under this key.
    expect(screen.queryByText('Villa Gammarth')).toBeNull();

    await fireEvent.press(screen.getByText('Saisir une autre dépense'));
    expect(screen.queryByText('Reçu photographié')).toBeNull();
    await fireEvent.press(screen.getByText('Villa Gammarth'));
    await fill('40');
    picked.photos = [{ uri: 'file:///camera/autre.jpg', name: 'autre.jpg' }];
    files.set('file:///camera/autre.jpg', { modificationTime: 0 });
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await screen.findByText(/enregistrée : Carburant/);
    const rn7 = posted()[0];
    const villa = JSON.parse(api.history.post.find((request) => request.url?.endsWith('/worksites/villa/expenses'))?.data as string);
    expect(villa.receiptFileId).toBe('f-villa');
    expect(villa.clientId).not.toBe(rn7.clientId);
  });

  it('sends to the worksite shown after a try, even when the list comes back in another order', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ ...RECORDER.accesses[0], worksiteIds: ['rn7', 'villa'] }] });
    api.onGet(`${BASE}/my-worksites`).reply(200, [worksite('rn7', 'RN7 nord'), worksite('villa', 'Villa Gammarth')]);
    api.onPost(EXPENSES_URL).networkErrorOnce();
    api.onPost(`${BASE}/worksites/villa/expenses`).reply(201, recorded({ worksiteId: 'villa' }));
    await open();
    await screen.findByText('RN7 nord');
    await fill('40');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await screen.findByText(/Pas de réseau/);

    api.onGet(`${BASE}/my-worksites`).reply(200, [worksite('villa', 'Villa Gammarth'), worksite('rn7', 'RN7 nord')]);
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await act(async () => queries.invalidateQueries());
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await screen.findByText(/enregistrée : Carburant/);
    expect(posted()).toHaveLength(2);
    expect(api.history.post.some((request) => request.url?.endsWith('/worksites/villa/expenses'))).toBe(false);
  });

  it('starts again under a new key when the key named another entry', async () => {
    api
      .onPost(EXPENSES_URL)
      .replyOnce(409, { message: 'x', errors: [{ field: 'clientId', code: 'expenses.errors.clientIdTaken' }] })
      .onPost(EXPENSES_URL)
      .reply(201, recorded());
    await open();
    await screen.findByText('RN7 nord');
    await fill('40');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await fireEvent.press(await screen.findByText('Recommencer'));
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await screen.findByText(/enregistrée : Carburant/);
    const [first, second] = posted();
    expect(second.clientId).not.toBe(first.clientId);
  });

  it('deletes the camera’s original even when it could not be prepared', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg' }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    manipulator.manipulateAsync.mockRejectedValueOnce(new Error('broken'));
    await open();
    await screen.findByText('RN7 nord');
    await act(async () => {
      await fireEvent.press(screen.getByText('Prendre')).catch(() => undefined);
    });
    expect(files.has('file:///camera/recu.jpg')).toBe(false);
  });

  it('shows the person’s last expenses there, a cancelled one as such', async () => {
    api.onGet(`${EXPENSES_URL}/mine`).reply(200, [recorded(), recorded({ id: 'e2', type: ExpenseType.REPAIR, cancelledAt: '2026-12-06T09:00:00Z' })]);
    await open();
    expect(await screen.findByText('Mes dernières dépenses ici')).toBeTruthy();
    expect(screen.getByText('12,500 DT')).toBeTruthy();
    expect(screen.getByText('Annulée')).toBeTruthy();
  });

  it('speaks Arabic, the shared labels included', async () => {
    await open('ar');
    expect(await screen.findByText('المحروقات')).toBeTruthy();
    expect(screen.getByText('من جيبي')).toBeTruthy();
    expect(screen.getByText('تسجيل المصروف')).toBeTruthy();
  });
});
