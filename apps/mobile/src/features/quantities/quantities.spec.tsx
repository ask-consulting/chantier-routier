import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { ApiError, Permission, PlanNodeLevel, QUANTITY_ERRORS, type IQuantityEntry, type ITaskContractItem, type IWorksitePlan, type IWorksiteTask } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { siteDay } from '@/features/attendance/model/attendance';
import { SessionProvider } from '@/features/session/session-provider';
import { ControlQueueProvider } from '@/features/worksites/offline/control-queue-provider';
import { ProgressScreen } from '@/features/worksites/ui/progress-screen';
import { apiClient, NetworkError, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks, router } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { fillPhone } from '@/test/phone-full';
import { pendingWrites } from '@/shared/offline/outbox';
import { pressTwice } from '@/test/press-twice';
import { byChapter, dayBefore, entryOf, quantityError, type QuantityForm } from './model/quantity';
import { bodyOf, isQueuedQuantity, nextDue, outcomeOf, type QueuedQuantity } from './offline/queue';
import { PlanningScreen } from '@/features/planning/ui/planning-screen';
import { QuantityQueueProvider } from './offline/queue-provider';
import { isKeptItem, keepQueue, readQueue } from './offline/storage';
import { QuantityScreen } from './ui/quantity-screen';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
let mockKeys = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-${String((mockKeys += 1)).padStart(12, '0')}` }));
/** A quantity with its unit, isolated left to right as the screen shows it. */
const ltr = (text: string) => `\u2066${text}\u2069`;
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const ITEMS_URL = `${BASE}/worksite-tasks/enrobe/contract-items`;
const RECENT_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/quantities`;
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
  section: null,
  ownMeasure: false,
  ...more,
});
const entry = (more: Partial<IQuantityEntry> = {}): IQuantityEntry => ({
  id: 'q1',
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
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
  jest.restoreAllMocks();
});
/** Past the first wait, and the network back: the queue tries again. */
const later = async () => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 6_000);
  await act(async () => goOffline());
  await act(async () => goOnline());
};

let client: QueryClient;
async function open(ui: React.ReactElement = <QuantityScreen worksiteId="00000000-0000-4000-8000-0000000007a7" taskId="enrobe" taskLabel="Chaussée › Enrobés" />, permissions = FOREMAN, locale: string | null = null) {
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] }] });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          <QuantityQueueProvider>
            <ControlQueueProvider>{ui}</ControlQueueProvider>
          </QuantityQueueProvider>
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const posts = () => api.history.post.filter((call) => call.url?.includes('/task-contract-items/')).map((call) => ({ url: full(call.url), body: JSON.parse(call.data) }));
const form = (more: Partial<QuantityForm> = {}): QuantityForm => ({ doneOn: '2026-12-07', quantity: '12,5', pkStart: '', pkEnd: '', note: '', ...more });

const ROADS = { id: 'sec-b', number: 'B', label: 'Chaussées', position: 2 };
const EARTH = { id: 'sec-a', number: 'A', label: 'Terrassements', position: 1 };
const MISC = { id: 'sec-c', number: null, label: 'Travaux divers', position: 3 };
const MISC_TOO = { id: 'sec-d', number: null, label: 'Travaux divers', position: 4 };
const ldi = (text: string) => `\u2068${text}\u2069`;

describe('a task’s items by chapter (docs/28)', () => {
  const item = (id: string, section: typeof ROADS | typeof MISC | null) => ({ id, section });

  it('orders the chapters as the schedule does, those without one last, the items as sent', () => {
    const groups = byChapter([item('1', ROADS), item('2', null), item('3', EARTH), item('4', ROADS)]);
    expect(groups.map((group) => [group.section?.id ?? null, group.items.map((one) => one.id)])).toEqual([
      ['sec-a', ['3']],
      ['sec-b', ['1', '4']],
      [null, ['2']],
    ]);
  });

  it('keeps apart two chapters of one name — grouped by their id', () => {
    expect(byChapter([item('1', MISC), item('2', MISC_TOO)])).toHaveLength(2);
  });

  it('is one group, the list as it was, when no item has a chapter', () => {
    const plain: { id: string; section?: null }[] = [item('1', null) as { id: string; section: null }, { id: '2' }];
    expect(byChapter(plain)).toEqual([{ section: null, items: plain }]);
  });

  it('reads back a task’s own quantity kept on the phone, the flag only as a yes or a no', () => {
    const kept = { id: 's1', taskId: 't', contractItemId: 'c', number: 'task:x', label: 'Enrobés', unit: 'm²', plannedQuantity: 1, plannedPkStartM: null, plannedPkEndM: null, dailyRate: null, done: 0, section: null };
    expect(isKeptItem({ ...kept, ownMeasure: true })).toBe(true);
    expect(isKeptItem({ ...kept, ownMeasure: false })).toBe(true);
    expect(isKeptItem(kept)).toBe(true);
    expect(isKeptItem({ ...kept, ownMeasure: 'yes' })).toBe(false);
  });

  it('reads back a copy kept before the chapters, and a chapter only as this app writes it', () => {
    const kept = { id: 's1', taskId: 't', contractItemId: 'c', number: '3.1', label: 'Bordures', unit: 'ml', plannedQuantity: 1, plannedPkStartM: null, plannedPkEndM: null, dailyRate: null, done: 0 };
    expect(isKeptItem(kept)).toBe(true);
    expect(isKeptItem({ ...kept, section: null })).toBe(true);
    expect(isKeptItem({ ...kept, section: ROADS })).toBe(true);
    expect(isKeptItem({ ...kept, section: MISC })).toBe(true);
    expect(isKeptItem({ ...kept, section: { ...ROADS, total: 12_000 } })).toBe(false);
    expect(isKeptItem({ ...kept, section: { ...ROADS, position: '2' } })).toBe(false);
    expect(isKeptItem({ ...kept, section: undefined })).toBe(false);
  });
});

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

    expect(await screen.findByText(`Prévu ${ltr('100 ml')} · fait ${ltr('40 ml')} · reste ${ltr('60 ml')}`)).toBeTruthy();
    expect(screen.getByText('Prévu du PK 1+200 au PK 1+650')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Quantité réalisée, en ml'), '12,5');
    await fireEvent.changeText(screen.getByLabelText('PK de début'), '1+200');
    await fireEvent.changeText(screen.getByLabelText('PK de fin'), '1+250');
    await fireEvent.press(screen.getByText('Enregistrer la quantité'));

    expect(await screen.findByText('Quantité gardée sur le téléphone : elle part dès que le réseau le permet.')).toBeTruthy();
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()).toEqual([{ url: recordUrl('s1'), body: { clientId: '00000000-0000-4000-8000-000000000001', doneOn: siteDay(), quantity: 12.5, pkStartM: 1200, pkEndM: 1250, note: null } }]);
    // Taken by the API: off the phone, and what is done read again.
    expect(await screen.findByText(`Prévu ${ltr('100 ml')} · fait ${ltr('52,5 ml')} · reste ${ltr('47,5 ml')}`)).toBeTruthy();
    expect(screen.queryByText(/pas encore envoyée/)).toBeNull();
    // Cleared for the next one, the day kept.
    expect(screen.getByLabelText('Quantité réalisée, en ml').props.value).toBe('');
  });

  it('never keeps nor shows a price, even when the account reads the budget', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1', { unitPrice: 45_000, plannedValue: 4_500_000 })]);
    await open();
    expect(await screen.findByText(`Prévu ${ltr('100 ml')} · fait ${ltr('40 ml')} · reste ${ltr('60 ml')}`)).toBeTruthy();
    const kept = client.getQueryCache().findAll({ queryKey: ['quantities'] }).map((query) => query.state.data);
    expect(JSON.stringify(kept)).not.toMatch(/(?<!\d)(?:45000|4500000)(?!\d)|unitPrice|plannedValue/);
    // Nor on the phone, where the items are kept for an entry without network.
    const stored = await AsyncStorage.multiGet(await AsyncStorage.getAllKeys());
    expect(stored.some(([key]) => key.includes('quantities.items.00000000-0000-4000-8000-0000000007a7.enrobe'))).toBe(true);
    expect(JSON.stringify(stored)).not.toMatch(/(?<!\d)(?:45000|4500000)(?!\d)|unitPrice|plannedValue/);
    expect(screen.queryByText(/45/)).toBeNull();
  });

  it('groups the items by chapter, headed by its number and name — those without one under « Sans chapitre »', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1', { section: ROADS }), share('s2', { number: '9.1', label: 'Nettoyage', section: null }), share('s3', { number: '1.4', label: 'Déblais', section: MISC })]);
    await open();
    expect(await screen.findByText(ldi('B · Chaussées'))).toBeTruthy();
    expect(screen.getByText(ldi('Travaux divers'))).toBeTruthy();
    expect(screen.getByText('Sans chapitre')).toBeTruthy();
    // Headings, in the schedule's order; their labels never carry the isolates.
    const order = screen.getAllByRole('header').map((heading) => heading.props.accessibilityLabel);
    expect(order).toEqual(['B · Chaussées', 'Travaux divers', 'Sans chapitre']);
    await fireEvent.press(screen.getByText('1.4 · Déblais'));
    expect(screen.getByLabelText('Quantité réalisée, en ml')).toBeTruthy();
  });

  it('heads nothing when no item has a chapter: the list as it was', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1', { section: null }), share('s2', { number: '3.2', label: 'Caniveaux' })]);
    await open();
    expect(await screen.findByText('3.2 · Caniveaux')).toBeTruthy();
    expect(screen.queryAllByRole('header')).toEqual([]);
    expect(screen.queryByText('Sans chapitre')).toBeNull();
  });

  it('keeps the chapters for offline, and says « بلا باب » in tounsi', async () => {
    api.onGet(ITEMS_URL).replyOnce(200, [share('s1', { section: ROADS }), share('s2', { number: '9.1', label: 'Nettoyage', section: null })]).onGet(ITEMS_URL).networkError();
    await open(undefined, undefined, 'ar');
    expect(await screen.findByText(ldi('B · Chaussées'))).toBeTruthy();
    await screen.unmount();

    await act(async () => goOffline());
    await open(undefined, undefined, 'ar');
    expect(await screen.findByText(ldi('B · Chaussées'))).toBeTruthy();
    expect(screen.getByText('بلا باب')).toBeTruthy();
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
    // Refused by the API: said on its row, kept until given up, never sent again.
    expect(await screen.findByText('Ce chantier est terminé : il ne prend plus de quantités.')).toBeTruthy();
    expect(screen.getByText(`3.1 · ${ltr('5 ml')}`)).toBeTruthy();
    await later();
    expect(posts()).toHaveLength(1);
    await fireEvent.press(screen.getByText('Abandonner cette saisie'));
    await waitFor(() => expect(screen.queryByText(`3.1 · ${ltr('5 ml')}`)).toBeNull());
  });

  it('pressed twice in the same instant: one entry', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1')]);
    await open();
    await fireEvent.changeText(await screen.findByLabelText('Quantité réalisée, en ml'), '5');
    await act(async () => goOffline());
    await pressTwice(screen.getByText('Enregistrer la quantité'));
    expect(await screen.findByText(/pas encore envoyée/)).toBeTruthy();
    expect(pendingWrites()).toBe(1);
    await screen.unmount();
  });

  it('keeps one entry for a tap pressed twice: the form is emptied once it is kept', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1')]);
    let answer: (value: [number, object]) => void = () => undefined;
    api.onPost(recordUrl('s1')).reply(() => new Promise((resolve) => (answer = resolve)));
    await open();
    await fireEvent.changeText(await screen.findByLabelText('Quantité réalisée, en ml'), '5');
    await fireEvent.press(screen.getByText('Enregistrer la quantité'));
    await waitFor(() => expect(posts()).toHaveLength(1));
    await fireEvent.press(screen.getByText('Enregistrer la quantité'));
    expect(await screen.findByText('Une quantité au-dessus de zéro, trois décimales au plus.')).toBeTruthy();
    expect(screen.getByText('1 quantité pas encore envoyée')).toBeTruthy();
    await act(async () => answer([201, entry()]));
    await waitFor(() => expect(screen.queryByText(/pas encore envoyée/)).toBeNull());
    expect(posts()).toHaveLength(1);
  });

  it('sends the same entry under the same key after no answer — the API keeps one', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1')]);
    api.onPost(recordUrl('s1')).replyOnce(500, {}).onPost(recordUrl('s1')).reply(200, entry());
    await open();
    await fireEvent.changeText(await screen.findByLabelText('Quantité réalisée, en ml'), '5');
    await fireEvent.press(screen.getByText('Enregistrer la quantité'));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(await screen.findByText('1 quantité pas encore envoyée')).toBeTruthy();
    await later();
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts()[1]).toEqual(posts()[0]);
    await waitFor(() => expect(screen.queryByText(/pas encore envoyée/)).toBeNull());
  });

  it('recorded, its answer lost: sent again under its key, given back (200), off the phone — counted once', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1')]);
    // As the API does (#306): recorded on the first send, the answer never arrives; the same key and body again, 200 and the same entry.
    api.onPost(recordUrl('s1')).timeoutOnce().onPost(recordUrl('s1')).reply(200, entry({ id: 'q-first' }));
    await open();
    await fireEvent.changeText(await screen.findByLabelText('Quantité réalisée, en ml'), '5');
    await fireEvent.press(screen.getByText('Enregistrer la quantité'));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(await screen.findByText('1 quantité pas encore envoyée')).toBeTruthy();
    await later();
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts()[1]).toEqual(posts()[0]);
    await waitFor(() => expect(screen.queryByText(/pas encore envoyée/)).toBeNull());
    await later();
    expect(posts()).toHaveLength(2);
  });

  it('says a key taken by something else, and never sends it again under a new one', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1')]);
    api.onPost(recordUrl('s1')).reply(409, { message: 'x', errors: [{ field: 'clientId', code: QUANTITY_ERRORS.clientIdTaken, message: 'x' }] });
    await open();
    await fireEvent.changeText(await screen.findByLabelText('Quantité réalisée, en ml'), '5');
    await fireEvent.press(screen.getByText('Enregistrer la quantité'));
    expect(await screen.findByText(/Cette saisie a déjà servi pour une autre quantité/)).toBeTruthy();
    await later();
    expect(posts()).toHaveLength(1);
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

  it('names a task’s own quantity as such — never its internal number — and keeps an entry on it offline', async () => {
    const own = share('own', { number: 'task:0b6f3a2e-6c1d-4c5e-9a1b-2f3e4d5c6b7a', label: 'Enrobés', unit: 'm²', section: null, ownMeasure: true });
    api.onGet(ITEMS_URL).reply(200, [own]);
    api.onPost(recordUrl('own')).reply(201, entry({ taskContractItemId: 'own' }));
    await open();
    expect(await screen.findByText('Quantité de la tâche')).toBeTruthy();
    expect(screen.queryByText(/task:/)).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Quantité réalisée, en m²'), '5');
    await act(async () => goOffline());
    await fireEvent.press(screen.getByText('Enregistrer la quantité'));
    expect(await screen.findByText(`Quantité de la tâche · ${ltr('5 m²')}`)).toBeTruthy();
    expect(screen.queryByText(/task:/)).toBeNull();
    // Read back from the phone: its 41-character number does not leave it out of the queue.
    const { queue } = await readQueue('u1');
    expect(queue).toEqual([expect.objectContaining({ shareId: 'own', ownMeasure: true })]);
    await act(async () => goOnline());
    await waitFor(() => expect(posts()).toHaveLength(1));
  });

  it('keeps an entry made offline, says it waits, and sends it once online', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1')]);
    api.onPost(recordUrl('s1')).reply(201, entry());
    await open();
    await fireEvent.changeText(await screen.findByLabelText('Quantité réalisée, en ml'), '5');
    await act(async () => goOffline());
    await fireEvent.press(screen.getByText('Enregistrer la quantité'));
    expect(await screen.findByText('1 quantité pas encore envoyée')).toBeTruthy();
    expect(posts()).toEqual([]);
    await act(async () => goOnline());
    await waitFor(() => expect(posts()).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText(/pas encore envoyée/)).toBeNull());
  });

  it('the phone full: never « kept » — said to be in memory only', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1')]);
    await open();
    await fireEvent.changeText(await screen.findByLabelText('Quantité réalisée, en ml'), '5');
    await act(async () => goOffline());
    const free = fillPhone();
    try {
      await fireEvent.press(screen.getByText('Enregistrer la quantité'));
      expect((await screen.findAllByText(/^Le téléphone n’a pas pu garder cette saisie/)).length).toBeGreaterThan(0);
      expect(screen.queryByText(/^Quantité gardée/)).toBeNull();
    } finally {
      free();
    }
  });

  it('enters without network on the items read last, and says when they were read', async () => {
    api.onGet(ITEMS_URL).replyOnce(200, [share('s1')]).onGet(ITEMS_URL).networkError();
    await open();
    expect(await screen.findByText(`Prévu ${ltr('100 ml')} · fait ${ltr('40 ml')} · reste ${ltr('60 ml')}`)).toBeTruthy();
    await screen.unmount();

    await act(async () => goOffline());
    await open();
    expect(await screen.findByText(/Hors réseau : articles lus le/)).toBeTruthy();
    expect(screen.getByLabelText('Quantité réalisée, en ml')).toBeTruthy();
  });

  it('still enters offline when the API sends a field this app does not know yet, such as a chapter', async () => {
    // A field added by the API is not kept: the copy on the phone stays the one this app reads back.
    api.onGet(ITEMS_URL).replyOnce(200, [{ ...share('s1'), sectionId: 'sec-1' }]).onGet(ITEMS_URL).networkError();
    await open();
    expect(await screen.findByText(`Prévu ${ltr('100 ml')} · fait ${ltr('40 ml')} · reste ${ltr('60 ml')}`)).toBeTruthy();
    await screen.unmount();

    await act(async () => goOffline());
    await open();
    expect(await screen.findByText(/Hors réseau : articles lus le/)).toBeTruthy();
    expect(screen.getByLabelText('Quantité réalisée, en ml')).toBeTruthy();
  });

  it('says so when the items were never read on this phone', async () => {
    api.onGet(ITEMS_URL).networkError();
    await act(async () => goOffline());
    await open();
    expect(await screen.findByText(/n’ont pas encore été lus sur ce téléphone/)).toBeTruthy();
  });

  it('is closed to whoever does not record quantities on the worksite', async () => {
    await open(undefined, [Permission.WORKSITE_READ, Permission.CONTRACT_READ]);
    expect(await screen.findByText('Vous ne saisissez pas les quantités de ce chantier.')).toBeTruthy();
    expect(api.history.get.some((call) => full(call.url) === ITEMS_URL)).toBe(false);
  });

  it('speaks Arabic, the stretch kept as the site writes it', async () => {
    api.onGet(ITEMS_URL).reply(200, [share('s1')]);
    await open(undefined, FOREMAN, 'ar');
    expect(await screen.findByText(`المبرمج ${ltr('100 ml')} · اللي تعمل ${ltr('40 ml')} · اللي قعد ${ltr('60 ml')}`)).toBeTruthy();
    expect(screen.getByText('المبرمج من PK 1+200 لين PK 1+650')).toBeTruthy();
    expect(screen.getByText('سجّل الكمية')).toBeTruthy();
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
    api.onGet(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/plan`).reply(200, PLAN);
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText('Enrobés')).toBeTruthy();
    expect(screen.getAllByText('Saisir une quantité')).toHaveLength(1);
    await fireEvent.press(screen.getByText('Saisir une quantité'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/quantities', params: { worksite: '00000000-0000-4000-8000-0000000007a7', task: 'enrobe', label: 'Enrobés' } });
  });

  it('is not offered to whoever does not record quantities', async () => {
    api.onGet(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/plan`).reply(200, PLAN);
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, [Permission.WORKSITE_READ, Permission.PROGRESS_RECORD]);
    expect(await screen.findByText('Enrobés')).toBeTruthy();
    expect(screen.queryByText('Saisir une quantité')).toBeNull();
  });
});

describe('the entries kept on the phone', () => {
  const queued = (more: Partial<QueuedQuantity> = {}): QueuedQuantity => ({
    key: '00000000-0000-4000-8000-000000000001',
    worksiteId: '00000000-0000-4000-8000-0000000007a7',
    taskId: 'enrobe',
    taskLabel: 'Enrobés',
    shareId: 's1',
    itemNumber: '3.1',
    unit: 'ml',
    doneOn: '2026-12-07',
    quantity: 5,
    pkStartM: null,
    pkEndM: null,
    note: null,
    queuedAt: Date.now(),
    attempts: 0,
    nextTryAt: Date.now(),
    ...more,
  });

  it('says « en attente » beside the last value the API gave — never a value worked out, never a refused one (docs/27)', async () => {
    const task = (id: string, label: string, more: Partial<IWorksiteTask> = {}): IWorksiteTask => ({ id, level: PlanNodeLevel.TASK, label, isControl: false, plannedStart: null, plannedEnd: null, progress: 30, children: [], ...more });
    const plan: IWorksitePlan = {
      tasks: [
        task('enrobe', 'Enrobés', { progressBy: 'quantities', measure: { planned: 100, done: 30, unit: 't' } }),
        task('bordures', 'Bordures', { progressBy: 'quantities', measure: { planned: 50, done: 10, unit: 'ml' } }),
      ],
    };
    api.onGet(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/plan`).reply(200, plan);
    // No answer from the API: two stay waiting on Enrobés. One refused is said in « En attente », not here.
    const RECORD = /task-contract-items/;
    api.onPost(RECORD).networkError();
    await keepQueue('u1', [
      queued(),
      queued({ key: '00000000-0000-4000-8000-0000000000aa' }),
      queued({ key: '00000000-0000-4000-8000-0000000000bb', refused: 'dayInFuture' }),
    ]);
    await open(<PlanningScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    // In the tree: beside the API's figures, never in their place; the refused one not counted.
    expect(await screen.findByText('Réalisé \u206630 / 100 t\u2069 · 2 en attente')).toBeTruthy();
    expect(screen.getByLabelText('Enrobés, sans dates, Réalisé 30 / 100 t · 2 en attente, avancement 30 %')).toBeTruthy();
    // Another task, nothing waiting: its value alone.
    expect(screen.getByLabelText('Bordures, sans dates, Réalisé 10 / 50 ml, avancement 30 %')).toBeTruthy();
    await screen.unmount();

    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, [...FOREMAN, Permission.PROGRESS_RECORD]);
    expect(await screen.findByText('Réalisé \u206630 / 100 t\u2069 · 2 en attente')).toBeTruthy();

    // Sent once the network is back: « en attente » goes, the value stays the API's.
    api.onPost(RECORD).reply(201, entry());
    await later();
    await waitFor(() => expect(screen.queryByText(/en attente/)).toBeNull());
    expect(await screen.findByText('Réalisé \u206630 / 100 t\u2069')).toBeTruthy();
  });

  it('sends the same body every time, its key with it', () => {
    expect(bodyOf(queued({ pkStartM: 1200, pkEndM: 1250, note: 'Côté droit' }))).toEqual({
      clientId: '00000000-0000-4000-8000-000000000001',
      doneOn: '2026-12-07',
      quantity: 5,
      pkStartM: 1200,
      pkEndM: 1250,
      note: 'Côté droit',
    });
  });

  it('reads back only what this app writes — never a field more, such as a price', () => {
    expect(isQueuedQuantity(queued())).toBe(true);
    expect(isQueuedQuantity(queued({ refused: 'worksiteCompleted' }))).toBe(true);
    expect(isQueuedQuantity({ ...queued(), unitPrice: 45_000 })).toBe(false);
    expect(isQueuedQuantity(queued({ quantity: 0 }))).toBe(false);
    expect(isQueuedQuantity(queued({ pkStartM: 1200 }))).toBe(false);
    expect(isQueuedQuantity(queued({ key: '../x' }))).toBe(false);
    expect(isQueuedQuantity(queued({ doneOn: 'hier' }))).toBe(false);
    expect(isQueuedQuantity({ ...queued(), refused: 'Texte libre' })).toBe(false);
    // A task's own quantity: flagged, its internal number 41 characters long.
    expect(isQueuedQuantity(queued({ itemNumber: 'task:0b6f3a2e-6c1d-4c5e-9a1b-2f3e4d5c6b7a', ownMeasure: true }))).toBe(true);
    expect(isQueuedQuantity({ ...queued(), ownMeasure: false })).toBe(false);
  });

  it('tries again on no answer or a server error, stops on a 401, and says any other refusal', () => {
    const refused = (status: number, code?: string, field = 'doneOn') => new ApiError(status, 'x', code ? [{ field, code, message: 'x' }] : undefined);
    expect(outcomeOf(new NetworkError(false))).toEqual({ kind: 'retry' });
    expect(outcomeOf(new NetworkError(true))).toEqual({ kind: 'retry' });
    expect(outcomeOf(refused(503))).toEqual({ kind: 'retry' });
    expect(outcomeOf(refused(429))).toEqual({ kind: 'retry' });
    expect(outcomeOf(refused(401))).toEqual({ kind: 'session' });
    expect(outcomeOf(refused(409, QUANTITY_ERRORS.clientIdTaken, 'clientId'))).toEqual({ kind: 'refused', reason: 'taken' });
    expect(outcomeOf(refused(409, 'form.errors.worksiteCompleted'))).toEqual({ kind: 'refused', reason: 'worksiteCompleted' });
    expect(outcomeOf(refused(404))).toEqual({ kind: 'refused', reason: 'notYours' });
    expect(outcomeOf(refused(400))).toEqual({ kind: 'refused', reason: 'invalid' });
  });

  it('the clock set back: an entry dated ahead is kept, brought back to now, and goes at once', async () => {
    const now = Date.now();
    await keepQueue('u1', [queued({ queuedAt: now + 60_000, nextTryAt: now + 60_000 }), queued({ key: '00000000-0000-4000-8000-0000000000bb', queuedAt: now + 3 * 365 * 24 * 3600 * 1000, nextTryAt: now + 3 * 365 * 24 * 3600 * 1000 })], now);
    const read = await readQueue('u1', now);
    expect(read.dropped).toBe(0);
    expect(read.queue).toEqual([expect.objectContaining({ queuedAt: now }), expect.objectContaining({ queuedAt: now, nextTryAt: now })]);
    expect(nextDue(read.queue, now)?.key).toBe('00000000-0000-4000-8000-000000000001');
  });

  it('gives up what was entered more than seven days ago, and counts it to say so', async () => {
    const now = Date.now();
    // Both dated from the same `now`: read a millisecond later, a date past `now` is one to come, thrown away.
    await keepQueue('u1', [queued({ key: '00000000-0000-4000-8000-0000000000aa', queuedAt: now - 8 * 24 * 3600 * 1000 }), queued({ queuedAt: now })], now);
    const read = await readQueue('u1', now);
    expect(read.queue.map((entry) => entry.key)).toEqual(['00000000-0000-4000-8000-000000000001']);
    expect(read.dropped).toBe(1);
    // Another account sees none of it.
    expect((await readQueue('u2', now)).queue).toEqual([]);
  });
});
