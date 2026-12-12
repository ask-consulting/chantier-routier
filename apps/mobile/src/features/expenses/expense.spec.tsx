import AsyncStorage from '@react-native-async-storage/async-storage';
import { dt } from '@/test/money';
import { ExpensePaidFrom, ExpenseType, parseExpenseAmount, Permission, STORAGE_QUOTA_EXCEEDED, type IExpense, type IMyWorksite } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import MockAdapter from 'axios-mock-adapter';
import { useEffect } from 'react';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { pendingWrites , resumeWrites, stopWrites } from '@/shared/offline/outbox';
import { keepPhoto } from '@/shared/offline/photo-store';
import { files, File, holdMoves } from '@/test/file-system';
import { holdPreparation, manipulator, picked, resetMocks, router } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { largeTextProblems } from '@/test/large-text';
import { fillPhone } from '@/test/phone-full';
import { pressTwice } from '@/test/press-twice';
import { dayOf } from '@/shared/lib/site-day';
import { LOCAL_ERROR_TRIES } from './offline/queue';
import { space } from '@/shared/theme/tokens';
import { ExpenseQueueProvider, useExpenseQueue } from './offline/queue-provider';
import type { QueuedExpense } from './offline/queue';
import { keepQueue, readQueue } from './offline/storage';
import { DroppedExpensesBanner } from './ui/dropped-banner';
import { ExpenseScreen } from './ui/expense-screen';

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
let clock: jest.SpyInstance | undefined;
/** The phone's clock, moved forward. */
function later(ms: number) {
  const now = Date.now();
  clock?.mockRestore();
  clock = jest.spyOn(Date, 'now').mockReturnValue(now + ms);
}
afterEach(() => {
  clock?.mockRestore();
  clock = undefined;
  resumeWrites();
  api.restore();
  renewals.restore();
});
async function networkBack() {
  await act(async () => goOffline());
  await act(async () => goOnline());
}
const keptOnPhone = async () => JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));
const RECEIPT = /^file:\/\/\/caches\/chantia-photos\/u1\/expenses-[0-9a-f-]{36}\.jpg$/;

/** The queue as the app holds it now. */
const probe: { queue?: ReturnType<typeof useExpenseQueue> } = {};
function Probe() {
  const value = useExpenseQueue();
  useEffect(() => {
    probe.queue = value;
  }, [value]);
  return null;
}

let queries: QueryClient;
async function open(locale: string | null = null) {
  queries = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <ExpenseQueueProvider>
          <I18nProvider accountLocale={locale} known>
            <Probe />
            <DroppedExpensesBanner />
            <ExpenseScreen />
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

describe('the amount, as written in Tunisia (the shared rule the screen reads with)', () => {
  it.each([
    ['12', 12_000],
    ['12,5', 12_500],
    ['12,500', 12_500],
    ['12.5', 12_500],
    ['0,250', 250],
    [' 350 ', 350_000],
  ])('reads %s as %i millimes', (input, millimes) => {
    expect(parseExpenseAmount(input)).toBe(millimes);
  });

  it.each(['1 234', '1.234,5', '12,5001', '0', '0,000', '-5', '12,', ',5', 'abc', '', '1000001'])('refuses « %s »', (input) => {
    expect(parseExpenseAmount(input)).toBeNull();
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
    expect(screen.getByText(`Montant reconnu : ${dt('12,500 DT')}`)).toBeTruthy();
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

    expect(await screen.findByText(`Dépense de ${dt('12,500 DT')} enregistrée : Carburant.`)).toBeTruthy();
    expect(posted()).toEqual([
      { clientId: expect.stringMatching(/^[0-9a-f-]{36}$/), type: 'fuel', amount: 12_500, spentOn: dayOf(new Date(), 1), label: null, supplier: null, paidFrom: 'own_pocket', receiptFileId: null },
    ]);
    await fireEvent.press(screen.getByText('Retour'));
    expect(router.back).toHaveBeenCalled();
  });

  it('keeps it on the phone without network — the entry, its amount with it — and sends it when the network is back', async () => {
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await open();
    await screen.findByText('RN7 nord');
    await act(async () => goOffline());
    await fill('12,5');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));

    expect(await screen.findByText(/gardée sur le téléphone : Carburant/)).toBeTruthy();
    expect(posted()).toHaveLength(0);
    expect(pendingWrites()).toBe(1);
    expect(await keptOnPhone()).toContain('12500');

    await act(async () => goOnline());
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(await screen.findByText(`Dépense de ${dt('12,500 DT')} enregistrée : Carburant.`)).toBeTruthy();
    expect(pendingWrites()).toBe(0);
    // Sent: the amount leaves the phone with it.
    await waitFor(async () => expect(await keptOnPhone()).not.toMatch(/(?<!\d)(?:12500)(?!\d)/));
  });

  it('the phone full: never « kept » — said to be in memory only', async () => {
    await open();
    await screen.findByText('RN7 nord');
    await act(async () => goOffline());
    await fill('12,5');
    const free = fillPhone();
    try {
      await fireEvent.press(screen.getByText('Enregistrer la dépense'));
      expect((await screen.findAllByText(/^Le téléphone n’a pas pu garder cette saisie/)).length).toBeGreaterThan(0);
      expect(screen.queryByText(/ardée sur le téléphone/)).toBeNull();
      // And on its own row, back on the form.
      await fireEvent.press(screen.getByText('Saisir une autre dépense'));
      expect(await screen.findByText(/^Le téléphone n’a pas pu garder cette saisie/)).toBeTruthy();
      expect(screen.queryByText(/ardée sur le téléphone/)).toBeNull();
    } finally {
      free();
    }
  });

  it('pressed twice in the same instant: one expense, with its receipt', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg', width: 3000, height: 4000 }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    const view = await open();
    await screen.findByText('RN7 nord');
    await fill('40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');
    api.onPost(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`).reply(201, { id: 'f1' });
    api.onPost(EXPENSES_URL).reply(201, recorded({ hasReceipt: true }));
    goOffline();
    await pressTwice(screen.getByText('Enregistrer la dépense'));
    await waitFor(() => expect(pendingWrites()).toBe(1));
    expect(posted()).toHaveLength(0);
    await act(async () => goOnline());
    await waitFor(() => expect(posted()).toHaveLength(1));
    await waitFor(() => expect(pendingWrites()).toBe(0));
    expect(posted()).toHaveLength(1);
    await view.unmount();
  });

  it('sends again under the same key, the receipt once, after a server error', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg', width: 3000, height: 4000 }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    api.onPost(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`).reply(201, { id: 'f1' });
    api.onPost(EXPENSES_URL).replyOnce(500, {}).onPost(EXPENSES_URL).reply(201, recorded({ hasReceipt: true }));
    await open();
    await screen.findByText('RN7 nord');
    await fill('40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(await screen.findByText(/gardée sur le téléphone/)).toBeTruthy();

    later(6_000);
    await networkBack();
    await waitFor(() => expect(posted()).toHaveLength(2));
    const [first, second] = posted();
    expect(second.clientId).toBe(first.clientId);
    expect([first.receiptFileId, second.receiptFileId]).toEqual(['f1', 'f1']);
    expect(api.history.post.filter((request) => request.url?.endsWith('/files'))).toHaveLength(1);
  });

  it('sent, but still on the phone at the next start: the same request again, its receipt not sent twice — and then it goes', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg' }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    api.onPost(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`).reply(201, { id: 'f1' });
    let free = () => {};
    const { removeItem } = AsyncStorage;
    // Recorded, and from then on the phone neither writes nor removes: the app is closed with the old queue on it.
    api.onPost(EXPENSES_URL).replyOnce(() => {
      free = fillPhone();
      AsyncStorage.removeItem = async () => {
        throw new Error('database or disk is full');
      };
      return [201, recorded({ hasReceipt: true })];
    });
    // The API's answer to a key it has, with the same content.
    api.onPost(EXPENSES_URL).reply(200, recorded({ hasReceipt: true }));
    try {
      const view = await open();
      await screen.findByText('RN7 nord');
      await fill('40');
      await fireEvent.press(screen.getByText('Prendre'));
      await screen.findByText('Reçu photographié');
      await fireEvent.press(screen.getByText('Enregistrer la dépense'));
      await screen.findByText(/enregistrée : Carburant/);
      await view.unmount();
    } finally {
      free();
      AsyncStorage.removeItem = removeItem;
    }
    expect((await readQueue('u1')).queue).toHaveLength(1);

    await open();
    await waitFor(() => expect(posted()).toHaveLength(2));
    const [first, second] = posted();
    expect(second).toEqual(first);
    expect(api.history.post.filter((request) => request.url?.endsWith('/files'))).toHaveLength(1);
    await waitFor(async () => expect((await readQueue('u1')).queue).toEqual([]));
    expect(posted()).toHaveLength(2);
  });

  it('leaves no photo behind: the camera’s original once prepared, the one replaced, the one sent', async () => {
    api.onPost(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`).reply(201, { id: 'f1' });
    api.onPost(EXPENSES_URL).reply(201, recorded({ hasReceipt: true }));
    await open();
    await screen.findByText('RN7 nord');
    await act(async () => goOffline());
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
    await screen.findByText(/gardée sur le téléphone/);
    // Moved, never copied: the queue's own receipt, and nothing else.
    expect([...files.keys()]).toEqual([expect.stringMatching(RECEIPT)]);

    await act(async () => goOnline());
    await screen.findByText(/enregistrée : Carburant/);
    expect([...files.keys()]).toEqual([]);
  });

  it.each([
    [403, {}, 'Vous ne pouvez pas saisir de dépense sur ce chantier.'],
    [409, { message: 'x', errors: [{ field: 'clientId', code: 'expenses.errors.clientIdTaken' }] }, 'Cette saisie a déjà servi pour une autre dépense. Recommencez pour l’envoyer comme une nouvelle.'],
    [400, { message: 'x', errors: [{ field: 'spentOn', code: 'form.errors.invalid' }] }, 'La date de la dépense n’est pas acceptée.'],
    [400, { message: 'x', errors: [{ field: 'receiptFileId', code: 'form.errors.invalid' }] }, 'La photo du justificatif n’a pas été acceptée. Reprenez-la.'],
  ])('a %i is said, kept on its row, and not sent again until given up', async (status, body, words) => {
    api.onPost(EXPENSES_URL).reply(status, body);
    await open();
    await screen.findByText('RN7 nord');
    await fill('40');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    expect((await screen.findAllByText(words)).length).toBeGreaterThan(0);
    await networkBack();
    expect(posted()).toHaveLength(1);
    expect(pendingWrites()).toBe(0);

    await fireEvent.press(screen.getByText('Saisir une autre dépense'));
    await fireEvent.press(screen.getByText('Abandonner'));
    await waitFor(() => expect(screen.queryByText(words)).toBeNull());
    expect(await keptOnPhone()).not.toMatch(/(?<!\d)(?:40000)(?!\d)/);
  });

  it('gives up what waited past seven days, its receipt with it, and says so until read', async () => {
    const old: QueuedExpense = { key: '00000000-0000-4000-8000-000000000099', worksiteId: '00000000-0000-4000-8000-0000000007a7', worksiteName: 'RN7 nord', type: ExpenseType.FUEL, amount: 5_000, spentOn: '2026-11-20', label: null, supplier: null, paidFrom: ExpensePaidFrom.WORKSITE_CASH, withPhoto: true, queuedAt: Date.now() - 8 * 86_400_000, attempts: 3, nextTryAt: 0 };
    await keepQueue('u1', [old]);
    files.set('file:///prepared.jpg', { modificationTime: Date.now() });
    await keepPhoto('u1', '00000000-0000-4000-8000-000000000099', 'file:///prepared.jpg', 'expenses');

    await open();
    expect(await screen.findByText(/1 dépense saisie il y a plus de 7 jours/)).toBeTruthy();
    expect(posted()).toHaveLength(0);
    expect([...files.keys()]).toEqual([]);
    await fireEvent.press(screen.getByText('J’ai compris'));
    await waitFor(() => expect(screen.queryByText(/il y a plus de 7 jours/)).toBeNull());
    expect((await readQueue('u1')).dropped).toBe(0);
  });

  it('sends nothing more once the account is being left: a switch while the receipt goes up', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg' }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    let answer: (value: [number, object]) => void = () => undefined;
    api.onPost(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`).reply(() => new Promise((resolve) => (answer = resolve)));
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
    // Stopped with the account: nothing sent under the next one's token, the expense still kept.
    expect(posted()).toHaveLength(0);
    expect(await keptOnPhone()).toContain('40000');
  });

  it('sends a refused key again as a new expense, under a new key, its receipt with it', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg' }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    api.onPost(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`).reply(201, { id: 'f1' });
    api
      .onPost(EXPENSES_URL)
      .replyOnce(409, { message: 'x', errors: [{ field: 'clientId', code: 'expenses.errors.clientIdTaken' }] })
      .onPost(EXPENSES_URL)
      .reply(201, recorded({ hasReceipt: true }));
    await open();
    await screen.findByText('RN7 nord');
    await fill('40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await fireEvent.press(screen.getByText('Saisir une autre dépense'));
    await fireEvent.press(await screen.findByText('Recommencer'));

    await waitFor(() => expect(posted()).toHaveLength(2));
    const [first, second] = posted();
    expect(second.clientId).not.toBe(first.clientId);
    expect(second.receiptFileId).toBe('f1');
    await waitFor(() => expect([...files.keys()]).toEqual([]));
    expect(pendingWrites()).toBe(0);
  });

  it('sends its receipt again when the API holds that file as another expense’s: nothing was recorded under this key', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg' }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    api.onPost(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`).replyOnce(201, { id: 'f1' }).onPost(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`).reply(201, { id: 'f2' });
    api
      .onPost(EXPENSES_URL)
      .replyOnce(409, { message: 'x', errors: [{ field: 'receiptFileId', code: 'expenses.errors.receiptTaken' }] })
      .onPost(EXPENSES_URL)
      .reply(201, recorded({ hasReceipt: true }));
    await open();
    await screen.findByText('RN7 nord');
    await fill('40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    // Never told it may be recorded: it is not, and it still waits to leave.
    expect(screen.queryByText(/semble déjà enregistrée/)).toBeNull();

    later(6_000);
    await networkBack();
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted().map((body) => body.receiptFileId)).toEqual(['f1', 'f2']);
    expect(posted()[1].clientId).toBe(posted()[0].clientId);
    await waitFor(() => expect([...files.keys()]).toEqual([]));
  });

  it('sends its receipt again from the phone when the API refuses the file sent — a phone days late, the file purged', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg' }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    api.onPost(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`).replyOnce(201, { id: 'f1' }).onPost(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`).reply(201, { id: 'f2' });
    api
      .onPost(EXPENSES_URL)
      .replyOnce(400, { message: 'x', errors: [{ field: 'receiptFileId', code: 'form.errors.invalid' }] })
      .onPost(EXPENSES_URL)
      .reply(201, recorded({ hasReceipt: true }));
    await open();
    await screen.findByText('RN7 nord');
    await fill('40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    // Not refused: waiting to send its receipt again.
    expect(screen.queryByText(/La photo du justificatif n’a pas été acceptée/)).toBeNull();

    later(6_000);
    await networkBack();
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted().map((body) => body.receiptFileId)).toEqual(['f1', 'f2']);
    expect(posted()[1].clientId).toBe(posted()[0].clientId);
    await waitFor(() => expect([...files.keys()]).toEqual([]));
  });

  it('holds it for the person when the file is refused and the receipt has left the phone', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg' }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    api.onPost(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`).reply(201, { id: 'f1' });
    api.onPost(EXPENSES_URL).replyOnce(400, { message: 'x', errors: [{ field: 'receiptFileId', code: 'form.errors.invalid' }] });
    await open();
    await screen.findByText('RN7 nord');
    await fill('40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    files.clear();
    await fireEvent.press(screen.getByText('Saisir une autre dépense'));

    later(6_000);
    await networkBack();
    expect(await screen.findByText(/La photo du justificatif a disparu du téléphone/)).toBeTruthy();
    expect(posted()).toHaveLength(1);
  });

  it('says the receipt was not taken once it was sent again a few times, and sends it no more', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg' }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    let id = 0;
    api.onPost(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`).reply(() => [201, { id: `f${(id += 1)}` }]);
    api.onPost(EXPENSES_URL).reply(400, { message: 'x', errors: [{ field: 'receiptFileId', code: 'form.errors.invalid' }] });
    await open();
    await screen.findByText('RN7 nord');
    await fill('40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    for (let sent = 1; sent < LOCAL_ERROR_TRIES; sent += 1) {
      await waitFor(() => expect(posted()).toHaveLength(sent));
      later(10 * 60_000 * sent);
      await networkBack();
    }
    expect((await screen.findAllByText('La photo du justificatif n’a pas été acceptée. Reprenez-la.')).length).toBeGreaterThan(0);
    expect(posted()).toHaveLength(LOCAL_ERROR_TRIES);
    await networkBack();
    expect(posted()).toHaveLength(LOCAL_ERROR_TRIES);
  });

  it('holds an expense whose receipt left the phone: sent only once the person retakes it, or says to send without', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg' }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    api.onPost(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`).reply(201, { id: 'f2' });
    api.onPost(EXPENSES_URL).reply(201, recorded({ hasReceipt: true }));
    await open();
    await screen.findByText('RN7 nord');
    await act(async () => goOffline());
    await fill('40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await screen.findByText(/gardée sur le téléphone/);
    // iOS emptied its caches.
    files.clear();
    await fireEvent.press(screen.getByText('Saisir une autre dépense'));

    await act(async () => goOnline());
    expect(await screen.findByText(/La photo du justificatif a disparu du téléphone/)).toBeTruthy();
    expect(posted()).toHaveLength(0);
    expect(api.history.post.filter((request) => request.url?.endsWith('/files'))).toHaveLength(0);
    await networkBack();
    expect(posted()).toHaveLength(0);

    // Retaken: sent with its new receipt.
    picked.photos = [{ uri: 'file:///camera/nouveau.jpg', name: 'nouveau.jpg' }];
    files.set('file:///camera/nouveau.jpg', { modificationTime: 0 });
    await fireEvent.press(screen.getByText('Reprendre la photo'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0].receiptFileId).toBe('f2');
    await waitFor(() => expect([...files.keys()]).toEqual([]));
  });

  it('a photo retaken for a lost receipt that cannot be moved: the row still asks for one, no copy stays', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg' }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    await open();
    await screen.findByText('RN7 nord');
    await act(async () => goOffline());
    await fill('40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await screen.findByText(/gardée sur le téléphone/);
    files.clear();
    await fireEvent.press(screen.getByText('Saisir une autre dépense'));
    await act(async () => goOnline());
    await screen.findByText(/La photo du justificatif a disparu du téléphone/);
    // Its three buttons, and the form under them: none leaves the screen.
    expect(largeTextProblems()).toEqual([]);

    picked.photos = [{ uri: 'file:///camera/nouveau.jpg', name: 'nouveau.jpg' }];
    files.set('file:///camera/nouveau.jpg', { modificationTime: 0 });
    const move = jest.spyOn(File.prototype, 'move').mockRejectedValue(new Error('disk is full'));
    await fireEvent.press(screen.getByText('Reprendre la photo'));
    await waitFor(() => expect(move).toHaveBeenCalled());
    move.mockRestore();
    await waitFor(() => expect([...files.keys()]).toEqual([]));
    expect(screen.getByText(/La photo du justificatif a disparu du téléphone/)).toBeTruthy();
  });

  it('sends a lost receipt’s expense without it only when the person says so', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg' }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    api.onPost(EXPENSES_URL).reply(201, recorded());
    await open();
    await screen.findByText('RN7 nord');
    await act(async () => goOffline());
    await fill('40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await screen.findByText(/gardée sur le téléphone/);
    files.clear();
    await fireEvent.press(screen.getByText('Saisir une autre dépense'));
    await act(async () => goOnline());
    await fireEvent.press(await screen.findByText('Envoyer sans le justificatif'));

    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0].receiptFileId).toBeNull();
    expect(api.history.post.filter((request) => request.url?.endsWith('/files'))).toHaveLength(0);
  });

  describe('the company’s space full (409 storageQuotaExceeded)', () => {
    const full = { statusCode: 409, message: 'x', errors: [{ field: 'file', code: STORAGE_QUOTA_EXCEEDED, message: 'x' }] };
    const FILES_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`;
    const uploads = () => api.history.post.filter((request) => request.url?.endsWith('/files'));
    const receipts = () => [...files.keys()].filter((uri) => RECEIPT.test(uri));
    /** One with its receipt, entered, and the form ready for another. */
    const enter = async () => {
      picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg' }];
      files.set('file:///camera/recu.jpg', { modificationTime: 0 });
      await open();
      await screen.findByText('RN7 nord');
      await fill('40');
      await fireEvent.press(screen.getByText('Prendre'));
      await screen.findByText('Reçu photographié');
      await fireEvent.press(screen.getByText('Enregistrer la dépense'));
      await fireEvent.press(await screen.findByText('Saisir une autre dépense'));
    };

    it('its receipt stays on the phone, nothing is sent on its own; tried again on demand, whole, under the same key', async () => {
      api.onPost(FILES_URL).replyOnce(409, full).onPost(FILES_URL).reply(201, { id: 'f1' });
      api.onPost(EXPENSES_URL).reply(201, recorded({ hasReceipt: true }));
      await enter();
      expect(await screen.findByText(/l’espace de l’entreprise pour les fichiers est plein/)).toBeTruthy();
      expect(receipts()).toHaveLength(1);
      const { key, refused } = (await readQueue('u1')).queue[0]!;
      expect(refused).toBe('storageFull.note');
      later(10 * 60_000);
      await networkBack();
      expect([uploads().length, posted().length]).toEqual([1, 0]);

      await fireEvent.press(screen.getByText('Réessayer'));
      await waitFor(() => expect(posted()).toEqual([expect.objectContaining({ clientId: key, receiptFileId: 'f1' })]));
      await waitFor(() => expect(receipts()).toEqual([]));
    });

    it('sent without its receipt on demand only, under the same key: nothing was recorded under it', async () => {
      api.onPost(FILES_URL).reply(409, full);
      api.onPost(EXPENSES_URL).reply(201, recorded());
      await enter();
      await screen.findByText(/pour les fichiers est plein/);
      const { key } = (await readQueue('u1')).queue[0]!;
      await fireEvent.press(screen.getByText('Envoyer sans le justificatif'));
      await waitFor(() => expect(posted()).toEqual([expect.objectContaining({ clientId: key, receiptFileId: null })]));
      expect(uploads()).toHaveLength(1);
      await waitFor(() => expect(receipts()).toEqual([]));
    });

    it('sent without an answer: never offered without its receipt, never changed under its key', async () => {
      api.onPost(FILES_URL).reply(201, { id: 'f1' });
      api.onPost(EXPENSES_URL).networkErrorOnce().onPost(EXPENSES_URL).reply(201, recorded({ hasReceipt: true }));
      await enter();
      await waitFor(() => expect(posted()).toHaveLength(1));
      expect(screen.queryByText('Envoyer sans le justificatif')).toBeNull();
      const { key } = (await readQueue('u1')).queue[0]!;
      await act(async () => {
        probe.queue!.sendWithoutPhoto(key);
        probe.queue!.retry(key);
      });
      expect(posted()).toHaveLength(1);
      later(6_000);
      await networkBack();
      await waitFor(() => expect(posted()).toHaveLength(2));
      expect(posted()[1]).toEqual(posted()[0]);
    });
  });

  it('records nothing given up while its receipt was going up', async () => {
    picked.photos = [{ uri: 'file:///camera/recu.jpg', name: 'recu.jpg' }];
    files.set('file:///camera/recu.jpg', { modificationTime: 0 });
    let answer: (value: [number, object]) => void = () => undefined;
    api.onPost(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`).reply(() => new Promise((resolve) => (answer = resolve)));
    api.onPost(EXPENSES_URL).replyOnce(500, {});
    await open();
    await screen.findByText('RN7 nord');
    await act(async () => goOffline());
    await fill('40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Reçu photographié');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await screen.findByText(/gardée sur le téléphone/);
    await fireEvent.press(screen.getByText('Saisir une autre dépense'));

    await act(async () => goOnline());
    await waitFor(() => expect(api.history.post.some((request) => request.url?.endsWith('/files'))).toBe(true));
    // Given up while the receipt is on its way.
    await fireEvent.press(screen.getByText('Abandonner'));
    await act(async () => answer([201, { id: 'f1' }]));
    await act(() => new Promise((done) => setTimeout(done, 50)));

    expect(posted()).toHaveLength(0);
    expect(await keptOnPhone()).not.toMatch(/(?<!\d)(?:40000)(?!\d)/);
    // Its receipt left the phone with it.
    expect([...files.keys()]).toEqual([]);
  });

  it('left right after it is saved, its photo still being moved: the photo stays with it', async () => {
    await open();
    await screen.findByText('RN7 nord');
    await act(async () => goOffline());
    await fill('12,5');
    picked.photos = [{ uri: 'file:///camera/a.jpg', name: 'a.jpg' }];
    files.set('file:///camera/a.jpg', { modificationTime: 0 });
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Refaire');
    const letGo = holdMoves();
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await screen.unmount();
    letGo();
    await waitFor(() => expect([...files.keys()]).toEqual([expect.stringContaining('/chantia-photos/')]));
  });

  it('left right after it is saved, and the photo cannot be moved: no copy stays on the phone', async () => {
    await open();
    await screen.findByText('RN7 nord');
    await act(async () => goOffline());
    await fill('12,5');
    picked.photos = [{ uri: 'file:///camera/a.jpg', name: 'a.jpg' }];
    files.set('file:///camera/a.jpg', { modificationTime: 0 });
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Refaire');
    const letGo = holdMoves();
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    await screen.unmount();
    letGo('refused');
    await waitFor(() => expect([...files.keys()]).toEqual([]));
  });

  it('not saved for its photo: said, and the photo goes when the form is left', async () => {
    await open();
    await screen.findByText('RN7 nord');
    await act(async () => goOffline());
    await fill('12,5');
    picked.photos = [{ uri: 'file:///camera/a.jpg', name: 'a.jpg' }];
    files.set('file:///camera/a.jpg', { modificationTime: 0 });
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Refaire');
    const move = jest.spyOn(File.prototype, 'move').mockRejectedValue(new Error('disk is full'));
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    expect(await screen.findByText('La dépense n’a pas été enregistrée. Réessayez.')).toBeTruthy();
    move.mockRestore();
    expect([...files.keys()]).toHaveLength(1);
    await screen.unmount();
    expect([...files.keys()]).toEqual([]);
  });

  it('left while its photo is made ready: no copy stays on the phone', async () => {
    await open();
    await screen.findByText('RN7 nord');
    const finish = holdPreparation();
    files.set('file:///camera/late.jpg', { modificationTime: 0 });
    picked.photos = [{ uri: 'file:///camera/late.jpg', name: 'late.jpg' }];
    // Not awaited: the press ends with the photo, held until `finish`.
    const pressed = fireEvent.press(screen.getByText('Prendre'));
    await waitFor(() => expect(manipulator.manipulateAsync).toHaveBeenCalledTimes(1));
    await screen.unmount();
    finish();
    await pressed;
    await waitFor(() => expect([...files.keys()]).toEqual([]));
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

  it('two worksites of the same name: each with its code', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ ...RECORDER.accesses[0], worksiteIds: ['00000000-0000-4000-8000-0000000007a7', 'villa'] }] });
    api.onGet(`${BASE}/my-worksites`).reply(200, [{ ...worksite('villa', 'RN7 nord'), code: 'CH-1' }, { ...worksite('00000000-0000-4000-8000-0000000007a7', 'RN7 nord'), code: 'CH-2' }]);
    await open();
    expect(await screen.findByText('\u2068RN7 nord\u2069 · \u2068CH-1\u2069')).toBeTruthy();
    expect(screen.getByText('\u2068RN7 nord\u2069 · \u2068CH-2\u2069')).toBeTruthy();
  });

  it('shows the person’s last expenses there, a cancelled one as such', async () => {
    api.onGet(`${EXPENSES_URL}/mine`).reply(200, [recorded(), recorded({ id: 'e2', type: ExpenseType.REPAIR, cancelledAt: '2026-12-06T09:00:00Z' })]);
    await open();
    expect(await screen.findByText('Mes dernières dépenses ici')).toBeTruthy();
    expect(screen.getByText(dt('12,500 DT'))).toBeTruthy();
    expect(screen.getByText('Annulée')).toBeTruthy();
  });

  describe('an advance and its worker (docs/21 §3)', () => {
    const ZIED = '00000000-0000-4000-8000-0000000000a7';
    const WORKERS_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/expenses/workers`;
    async function advance(amount = '50') {
      await fireEvent.changeText(await screen.findByLabelText('Montant'), amount);
      await fireEvent.press(screen.getByText('Avance'));
    }

    it('asks who receives it, from the worksite’s team, and sends their id — the team read only for an advance', async () => {
      api.onGet(WORKERS_URL).reply(200, [{ id: ZIED, name: 'Zied Hammami', rate: 35_000 }]);
      api.onPost(EXPENSES_URL).reply(201, recorded({ type: ExpenseType.ADVANCE, workerId: ZIED, workerName: 'Zied Hammami' }));
      await open();
      await screen.findByText('RN7 nord');
      await fill('12');
      expect(screen.queryByText('Ouvrier qui reçoit l’avance')).toBeNull();
      expect(api.history.get.filter((request) => request.url?.endsWith('/expenses/workers'))).toHaveLength(0);

      await advance();
      await fireEvent.press(screen.getByText('Enregistrer la dépense'));
      expect(await screen.findByText('Choisissez l’ouvrier qui reçoit l’avance.')).toBeTruthy();
      expect(posted()).toHaveLength(0);

      await fireEvent.press(await screen.findByText('Zied Hammami'));
      await fireEvent.press(screen.getByText('Enregistrer la dépense'));
      await waitFor(() => expect(posted()).toHaveLength(1));
      expect(posted()[0]).toMatchObject({ type: 'advance', amount: 50_000, workerId: ZIED });
      // The team kept for the road: names only, never what else the API might say of them.
      const onPhone = await keptOnPhone();
      expect(onPhone).toContain('Zied Hammami');
      expect(onPhone).not.toMatch(/(?<!\d)(?:35000)(?!\d)/);
    });

    it('two of the same name: told apart by their trade, without network too, and none of it goes into the advance', async () => {
      const ALI = ['00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000b3'];
      const masons = [`\u2068\u2068Ali\u2069 · \u2068Maçon\u2069\u2069 (même nom)`];
      const welder = `\u2068Ali\u2069 · \u2068Soudeur\u2069`;
      api.onGet(WORKERS_URL).reply(200, [
        { id: ALI[0], name: 'Ali', qualification: 'Maçon', alike: true },
        { id: ALI[1], name: 'Ali', qualification: 'Maçon', alike: true },
        { id: ALI[2], name: 'Ali', qualification: 'Soudeur' },
      ]);
      api.onPost(EXPENSES_URL).reply(201, recorded({ type: ExpenseType.ADVANCE }));
      const first = await open();
      await screen.findByText('RN7 nord');
      await advance();
      expect(await screen.findAllByText(masons[0]!)).toHaveLength(2);
      expect(screen.getByText('Des ouvriers portent le même nom et rien ne les distingue ici : demandez au bureau lequel choisir.')).toBeTruthy();
      await first.unmount();

      api.onGet(WORKERS_URL).networkError();
      await open();
      await screen.findByText('RN7 nord');
      await advance();
      expect(await screen.findAllByText(masons[0]!)).toHaveLength(2);
      // None chosen beforehand.
      for (const chip of [...screen.getAllByLabelText(masons[0]!), screen.getByLabelText(welder)]) {
        expect(chip.props.accessibilityState).toEqual({ selected: false });
      }
      await fireEvent.press(screen.getByText(welder));
      goOffline();
      await fireEvent.press(screen.getByText('Enregistrer la dépense'));
      // Waiting on the phone: who it goes to, nothing of what told them apart.
      await waitFor(async () => expect((await readQueue('u1')).queue).toHaveLength(1));
      expect((await readQueue('u1')).queue[0]).toMatchObject({ workerId: ALI[2] });
      expect(JSON.stringify((await readQueue('u1')).queue)).not.toMatch(/Soudeur|alike|qualification/);
      goOnline();
      await waitFor(() => expect(posted()).toHaveLength(1));
      expect(posted()[0]).toMatchObject({ workerId: ALI[2] });
      expect(JSON.stringify(posted()[0])).not.toMatch(/Soudeur|alike|qualification/);
    });

    it('sends no worker on any other kind, one chosen first notwithstanding', async () => {
      api.onGet(WORKERS_URL).reply(200, [{ id: ZIED, name: 'Zied Hammami' }]);
      api.onPost(EXPENSES_URL).reply(201, recorded());
      await open();
      await screen.findByText('RN7 nord');
      await advance();
      await fireEvent.press(await screen.findByText('Zied Hammami'));
      await fireEvent.press(screen.getByText('Carburant'));
      await fireEvent.press(screen.getByText('Enregistrer la dépense'));
      await waitFor(() => expect(posted()).toHaveLength(1));
      expect(posted()[0]).not.toHaveProperty('workerId');
    });

    it('without network, picks from the team read before, says when, and sends the advance as kept once the network is back', async () => {
      api.onGet(WORKERS_URL).reply(200, [{ id: ZIED, name: 'Zied Hammami' }]);
      api.onPost(EXPENSES_URL).reply(201, recorded({ type: ExpenseType.ADVANCE }));
      const first = await open();
      await screen.findByText('RN7 nord');
      await advance();
      await screen.findByText('Zied Hammami');
      await first.unmount();

      api.onGet(WORKERS_URL).networkError();
      await open();
      await screen.findByText('RN7 nord');
      await act(async () => goOffline());
      await advance();
      expect(await screen.findByText(/Hors réseau : équipe lue le/)).toBeTruthy();
      await fireEvent.press(screen.getByText('Zied Hammami'));
      await fireEvent.press(screen.getByText('Enregistrer la dépense'));
      expect(await screen.findByText(/gardée sur le téléphone : Avance/)).toBeTruthy();
      expect(posted()).toHaveLength(0);

      await act(async () => goOnline());
      await waitFor(() => expect(posted()).toHaveLength(1));
      expect(posted()[0]).toMatchObject({ type: 'advance', workerId: ZIED });
    });

    it('says a worker refused on its row, and never sends it again', async () => {
      api.onGet(WORKERS_URL).reply(200, [{ id: ZIED, name: 'Zied Hammami' }]);
      api.onPost(EXPENSES_URL).reply(400, { message: 'x', errors: [{ field: 'workerId', code: 'expenses.errors.invalid', message: 'x' }] });
      await open();
      await screen.findByText('RN7 nord');
      await advance();
      await fireEvent.press(await screen.findByText('Zied Hammami'));
      await fireEvent.press(screen.getByText('Enregistrer la dépense'));
      expect(await screen.findByText(/Cet ouvrier ne peut pas recevoir d’avance sur ce chantier/)).toBeTruthy();
      await networkBack();
      later(10 * 60_000);
      await networkBack();
      expect(posted()).toHaveLength(1);
    });

    it('sends no worker gone from the team since it was chosen — asks again', async () => {
      const SAMI = '00000000-0000-4000-8000-0000000000a8';
      api.onGet(WORKERS_URL).replyOnce(200, [{ id: ZIED, name: 'Zied Hammami' }, { id: SAMI, name: 'Sami Trabelsi' }]).onGet(WORKERS_URL).reply(200, [{ id: SAMI, name: 'Sami Trabelsi' }]);
      api.onPost(EXPENSES_URL).reply(201, recorded({ type: ExpenseType.ADVANCE }));
      await open();
      await screen.findByText('RN7 nord');
      await advance();
      await fireEvent.press(await screen.findByText('Zied Hammami'));
      await act(async () => void (await queries.refetchQueries({ queryKey: ['expenses', 'u1', 'workers', '00000000-0000-4000-8000-0000000007a7'] })));
      await waitFor(() => expect(screen.queryByText('Zied Hammami')).toBeNull());
      await fireEvent.press(screen.getByText('Enregistrer la dépense'));
      expect(await screen.findByText('Choisissez l’ouvrier qui reçoit l’avance.')).toBeTruthy();
      expect(posted()).toHaveLength(0);
    });

    it('says when the worksite has nobody to give it to', async () => {
      api.onGet(WORKERS_URL).reply(200, []);
      await open();
      await screen.findByText('RN7 nord');
      await advance();
      expect(await screen.findByText(/Personne dans l’équipe de ce chantier/)).toBeTruthy();
    });
  });

  it('speaks Arabic, the shared labels included', async () => {
    await open('ar');
    expect(await screen.findByText('المحروقات')).toBeTruthy();
    expect(screen.getByText('من جيبي')).toBeTruthy();
    expect(screen.getByText('سجّل المصروف')).toBeTruthy();
  });
});

describe('the expense on a small phone, with a larger text', () => {
  const sizes = Dimensions.get('window');
  afterEach(() => act(async () => Dimensions.set({ window: sizes })));

  it.each([
    [320, 1, 3],
    [360, 1, 3],
    [360, 1.3, 2],
    [320, 2, 1],
  ])('%s wide, text at %s: %s tiles on a line, so no word is cut; what does not fit beside the receipt goes under it', async (width, fontScale, tiles) => {
    await act(async () => Dimensions.set({ window: { ...sizes, width, fontScale } }));
    const view = await open();
    await screen.findByText('RN7 nord');
    const styleOf = (node: { props: Record<string, unknown> } | null) => StyleSheet.flatten(node!.props.style as never) as object;
    // Added up as drawn: the tiles, the spaces between them, and what the card and the screen take on both sides.
    const tile = screen.getByText('Carburant').parent!;
    const { width: each } = styleOf(tile) as { width: number };
    const { gap } = styleOf(tile.parent) as { gap: number };
    const card = styleOf(tile.parent!.parent) as { padding: number; borderWidth: number };
    const room = width - 2 * (space.md + card.padding + card.borderWidth);
    const line = (count: number) => count * each + (count - 1) * gap;
    expect(line(tiles)).toBeLessThanOrEqual(room);
    expect(line(tiles + 1)).toBeGreaterThan(room);
    // Nothing left empty but what rounding takes.
    expect(room - line(tiles)).toBeLessThan(tiles + 1);
    const receipt = screen.getByText('Photo du justificatif').parent;
    expect(styleOf(receipt)).toMatchObject({ flexBasis: 80 * fontScale });
    expect(styleOf(receipt!.parent)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
    expect(largeTextProblems()).toEqual([]);
    await view.unmount();
  });
});
