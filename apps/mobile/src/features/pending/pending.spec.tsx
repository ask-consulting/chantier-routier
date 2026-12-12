import AsyncStorage from '@react-native-async-storage/async-storage';
import { ControlResult, MaterialUnit, ExpensePaidFrom, ExpenseType, Permission, type IMyWorksite } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { AccessibilityInfo, Text } from 'react-native';
import { AttendanceQueueProvider } from '@/features/attendance/offline/queue-provider';
import type { QueuedTap } from '@/features/attendance/offline/queue';
import { keepDay, keepQueue as keepTaps, readQueue as readTaps } from '@/features/attendance/offline/storage';
import { ExpenseQueueProvider } from '@/features/expenses/offline/queue-provider';
import type { QueuedExpense } from '@/features/expenses/offline/queue';
import { keepQueue, readQueue } from '@/features/expenses/offline/storage';
import { SessionProvider, useSession } from '@/features/session/session-provider';
import { ConsumptionQueueProvider } from '@/features/consumptions/offline/queue-provider';
import { keepQueue as keepConsumptions } from '@/features/consumptions/offline/storage';
import { QuantityQueueProvider } from '@/features/quantities/offline/queue-provider';
import { keepQueue as keepQuantities } from '@/features/quantities/offline/storage';
import { ControlQueueProvider } from '@/features/worksites/offline/control-queue-provider';
import type { QueuedCheck } from '@/features/worksites/offline/control-queue';
import { keepChecks } from '@/features/worksites/offline/control-storage';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resumeWrites } from '@/shared/offline/outbox';
import { pendingRows } from '@/shared/offline/pending-rows';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { PendingScreen } from './ui/pending-screen';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const K = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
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
const expense = (more: Partial<QueuedExpense> = {}): QueuedExpense => ({
  key: K(1),
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
  worksiteName: 'RN7 nord',
  type: ExpenseType.FUEL,
  amount: 12_500,
  spentOn: '2026-12-06',
  label: null,
  supplier: null,
  paidFrom: ExpensePaidFrom.COMPANY,
  withPhoto: false,
  queuedAt: Date.now() - 60_000,
  attempts: 0,
  nextTryAt: Date.now(),
  ...more,
});
const check = (more: Partial<QueuedCheck> = {}): QueuedCheck => ({
  key: K(9),
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
  taskId: 'plaque',
  taskLabel: 'Essai de plaque',
  result: ControlResult.ACCEPTED,
  comment: null,
  photos: [{ id: K(10) }],
  checkedAt: '2026-12-06T08:00:00.000Z',
  queuedAt: Date.now() - 30_000,
  attempts: 0,
  nextTryAt: Date.now(),
  refused: 'controls.errors.notAControl',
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
  api.onGet(`${BASE}/me/access`).reply(200, {
    accesses: [{ profileId: 'p1', profileName: 'Chef', permissions: [Permission.WORKSITE_READ, Permission.EXPENSE_RECORD], allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] }],
  });
  api.onGet(`${BASE}/my-worksites`).reply(200, [worksite('00000000-0000-4000-8000-0000000007a7', 'RN7 nord')]);
});
afterEach(() => {
  jest.restoreAllMocks();
  resumeWrites();
  api.restore();
  renewals.restore();
});

/** Signs out from within the screen's own tree: the providers stay mounted, the account changes under them. */
function Leaver() {
  const { signOut } = useSession();
  return <Text onPress={() => void signOut()}>Partir</Text>;
}

async function open(locale: string | null = null) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <AttendanceQueueProvider>
          <ExpenseQueueProvider>
            <ControlQueueProvider>
              <ConsumptionQueueProvider>
                <QuantityQueueProvider>
                  <I18nProvider accountLocale={locale} known>
                    <PendingScreen />
                    <Leaver />
                  </I18nProvider>
                </QuantityQueueProvider>
              </ConsumptionQueueProvider>
            </ControlQueueProvider>
          </ExpenseQueueProvider>
        </AttendanceQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

/** Everything the screen shows or reads aloud: what must never carry an amount. */
const said = () => JSON.stringify(screen.toJSON());

describe('« Envois en attente » (docs/23)', () => {
  it('lists every queue in one list, the oldest first: what, where, why — never an amount', async () => {
    await keepQueue('u1', [expense({ refused: 'expense.errors.notYours', label: 'Gasoil groupe' })]);
    await keepChecks('u1', [check()]);
    await open();

    expect(await screen.findByText('Dépense')).toBeTruthy();
    expect(screen.getByText('Contrôle')).toBeTruthy();
    expect(screen.getByText(/Carburant « .Gasoil groupe. », dimanche 6 décembre 2026/)).toBeTruthy();
    expect(screen.getByText('Refus : Vous ne pouvez pas saisir de dépense sur ce chantier.')).toBeTruthy();
    expect(screen.getByText('Refus : Cette tâche n’est plus un contrôle : rien n’a été enregistré.')).toBeTruthy();
    expect(await screen.findAllByText(/RN7 nord/)).toHaveLength(2);
    // The expense was entered first: it comes first.
    const order = said();
    expect(order.indexOf('Dépense')).toBeLessThan(order.indexOf('Contrôle'));
    // Its amount stays on the expenses' screen.
    // Any thousands mark — U+202F included, Intl's in French.
    expect(order).not.toMatch(/(?<!\d)(?:12\D?500)(?!\d)/);
    // What is read aloud has no bidi isolates: some readers say them.
    const read = screen.getByLabelText(/^Dépense, Carburant/).props.accessibilityLabel as string;
    expect([...read].filter((c) => c.charCodeAt(0) >= 0x2066 && c.charCodeAt(0) <= 0x2069)).toEqual([]);
    expect(read).toContain('Gasoil groupe');
  });

  it('says a quantity with its unit as one amount, isolated left to right in Arabic — a material’s unit agreed with its number (« 5 كياس »), the schedule’s as written', async () => {
    const LTR = (text: string) => `\u2066${text}\u2069`;
    const refusedLater = { queuedAt: Date.now() - 20_000, attempts: 1, nextTryAt: Date.now() };
    await keepConsumptions('u1', [
      { key: K(20), worksiteId: '00000000-0000-4000-8000-0000000007a7', taskId: 'base', taskLabel: 'Couche de base', materialId: 'm1', materialName: 'Ciment', unit: MaterialUnit.BAG, quantity: 5, usedOn: '2026-12-07', ...refusedLater, refused: 'materialUnknown' },
    ]);
    await keepQuantities('u1', [
      { key: K(21), worksiteId: '00000000-0000-4000-8000-0000000007a7', taskId: 'base', taskLabel: 'Bordures', shareId: 's1', itemNumber: '3.1', unit: 'ml', doneOn: '2026-12-07', quantity: 40, pkStartM: null, pkEndM: null, note: null, ...refusedLater, refused: 'invalid' },
    ]);
    await open('ar');
    expect(await screen.findByText(new RegExp(`${LTR('5 كياس')}`))).toBeTruthy();
    expect(screen.getByText(new RegExp(`${LTR('40 ml')}`))).toBeTruthy();
    // Read aloud, the same amount without the marks.
    const read = said();
    expect(read).toContain('5 كياس');
    expect(screen.queryByText(/units\./)).toBeNull();
  });

  it('gives one up only once the person confirms it — its buttons reachable inside its row', async () => {
    await keepQueue('u1', [expense({ refused: 'expense.errors.notYours' })]);
    await open();
    await screen.findByText('Dépense');

    // The block read in one go holds no button: on iOS, an accessible parent hides what it holds.
    expect(within(screen.getByLabelText(/^Dépense, Carburant/)).queryAllByRole('button')).toEqual([]);
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent');
    await fireEvent.press(screen.getByRole('button', { name: /^Abandonner : Dépense, Carburant/ }));
    expect(screen.getByText('Abandonner cette saisie (Dépense) ? Elle ne sera pas enregistrée.')).toBeTruthy();
    // Said aloud, and the reader taken to it.
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Abandonner cette saisie (Dépense) ? Elle ne sera pas enregistrée.'));
    expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
    await fireEvent.press(screen.getByText('Garder'));
    expect(screen.getByText('Dépense')).toBeTruthy();
    expect((await readQueue('u1')).queue).toHaveLength(1);

    await fireEvent.press(screen.getByRole('button', { name: /^Abandonner : Dépense/ }));
    // Asked: the row's own button gives way to the confirmation's.
    expect(screen.getAllByRole('button', { name: /^Abandonner : Dépense/ })).toHaveLength(1);
    await fireEvent.press(screen.getByRole('button', { name: /^Abandonner : Dépense/ }));
    expect(await screen.findByText('Rien en attente : tout ce qui a été saisi sur ce téléphone est parti.')).toBeTruthy();
    await waitFor(async () => expect((await readQueue('u1')).queue).toHaveLength(0));
  });

  it('offers « Réessayer maintenant » online only, and sends it under its key', async () => {
    api.onPost(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/expenses`).reply(201, { id: 'e1' });
    await keepQueue('u1', [expense({ attempts: 1, nextTryAt: Date.now() + 60_000 })]);
    await open();
    expect(await screen.findByText(/^Nouvel essai à /)).toBeTruthy();

    await act(async () => goOffline());
    expect(await screen.findByText('En attente du réseau')).toBeTruthy();
    expect(screen.queryByText('Réessayer maintenant')).toBeNull();

    await act(async () => goOnline());
    await fireEvent.press(await screen.findByRole('button', { name: /^Réessayer maintenant : Dépense/ }));
    await waitFor(() => expect(api.history.post.filter((request) => request.url?.endsWith('/expenses'))).toHaveLength(1));
    expect(JSON.parse(api.history.post[0]!.data as string)).toMatchObject({ clientId: K(1) });
    expect(await screen.findByText('Rien en attente : tout ce qui a été saisi sur ce téléphone est parti.')).toBeTruthy();
  });

  it('speaks Arabic', async () => {
    await keepQueue('u1', [expense({ refused: 'expense.errors.notYours' })]);
    await open('ar');
    expect(await screen.findByText('مصروف')).toBeTruthy();
    expect(screen.getByText(/^ترفض: /)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^نحّيه: مصروف/ })).toBeTruthy();
  });

  describe('the roll call’s taps (PR 3)', () => {
    // The roll call's ids are UUIDs (isQueuedTap): its own worksite, named like the other.
    const SITE = K(20);
    beforeEach(() => api.onGet(`${BASE}/my-worksites`).reply(200, [worksite('00000000-0000-4000-8000-0000000007a7', 'RN7 nord'), worksite(SITE, 'RN7 nord')]));
    const tap = (more: Partial<QueuedTap> = {}): QueuedTap => ({
      worksiteId: SITE,
      date: '2026-12-06',
      workerId: K(21),
      present: false,
      queuedAt: Date.now() - 90_000,
      attempts: 0,
      nextTryAt: Date.now(),
      ...more,
    });
    const day = {
      worksiteId: SITE,
      date: '2026-12-06',
      validatedAt: null,
      validatedBy: null,
      entries: [{ workerId: K(21), workerName: 'Zied Hammami', qualification: null, present: null, hours: null, taskId: null, tasks: [], corrections: [] }],
    };

    it('takes its rows away once its account is no longer the one in memory', async () => {
      await keepDay('u1', day);
      await keepTaps('u1', [tap({ refused: 'Ce pointage n’est pas modifiable depuis votre compte.' })]);
      const view = await open();
      await screen.findByText(/Zied Hammami/);
      expect(pendingRows().filter((row) => row.source === 'attendance')).toHaveLength(1);

      await view.unmount();
      // Not a name, not a day of the account left behind, for whoever opens the list next.
      expect(pendingRows().filter((row) => row.source === 'attendance')).toEqual([]);
    });

    it('takes its rows away when the account signs out, the providers still mounted', async () => {
      renewals.onPost(`${BASE}/auth/logout/session`).reply(204);
      await keepDay('u1', day);
      await keepTaps('u1', [tap({ refused: 'Ce pointage n’est pas modifiable depuis votre compte.' })]);
      await open();
      await screen.findByText(/Zied Hammami/);

      await fireEvent.press(screen.getByText('Partir'));
      await waitFor(() => expect(pendingRows().filter((row) => row.source === 'attendance')).toEqual([]));
      expect(screen.queryByText(/Zied Hammami/)).toBeNull();
      // Still on the phone, under its own account: given back once it signs in again.
      expect((await readTaps('u1')).queue).toHaveLength(1);
    });

    it('names the worker from the day kept, says a refusal, and gives up only a refused tap — after the person confirms', async () => {
      await keepDay('u1', day);
      await keepTaps('u1', [tap({ refused: 'Ce pointage n’est pas modifiable depuis votre compte.' }), tap({ workerId: K(22), attempts: 1, nextTryAt: Date.now() + 60_000 })]);
      await open();

      expect(await screen.findByText(/Zied Hammami. : absent, dimanche 6 décembre 2026/)).toBeTruthy();
      expect(screen.getByText(/^Un ouvrier : absent/)).toBeTruthy();
      expect(screen.getByText('Refus : Ce pointage n’est pas modifiable depuis votre compte.')).toBeTruthy();
      // Still on its way: corrected by tapping again on the roll call, never given up here.
      expect(screen.getAllByRole('button', { name: /^Abandonner : Pointage/ })).toHaveLength(1);

      await fireEvent.press(screen.getByRole('button', { name: /^Abandonner : Pointage, Zied/ }));
      await fireEvent.press(screen.getByRole('button', { name: /^Abandonner : Pointage, Zied/ }));
      await waitFor(() => expect(screen.queryByText(/Zied Hammami/)).toBeNull());
      expect(screen.getByText(/^Un ouvrier : absent/)).toBeTruthy();
    });

    it('sends one waiting on its timer now, online only', async () => {
      api.onPut(new RegExp(`/workers/${K(21)}$`)).reply(200, day);
      await keepTaps('u1', [tap({ attempts: 1, nextTryAt: Date.now() + 60_000 })]);
      await open();
      expect(await screen.findByText(/^Nouvel essai à /)).toBeTruthy();
      await act(async () => goOffline());
      await waitFor(() => expect(screen.queryByText('Réessayer maintenant')).toBeNull());
      expect(screen.getByText('En attente du réseau')).toBeTruthy();
      await act(async () => goOnline());

      await fireEvent.press(await screen.findByRole('button', { name: /^Réessayer maintenant : Pointage/ }));
      await waitFor(() => expect(api.history.put).toHaveLength(1));
      expect(JSON.parse(api.history.put[0]!.data as string)).toEqual({ present: false });
    });

  });
});

