import AsyncStorage from '@react-native-async-storage/async-storage';
import { dt } from '@/test/money';
import { fireEvent, render, screen, waitFor, act } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import type { IWorkerAttendanceMonth } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { SessionProvider } from '@/features/session/session-provider';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { translate } from '@/shared/i18n/i18n';
import { Locale } from '@chantia/shared';
import { monthCells, monthLabel, presence } from './model/team';
import { MemberScreen } from './ui/member-screen';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn' };
const PATH = '/worksites/ws-1/workers/w-1/attendance';
const TASK = { id: 't1', label: 'Couche de base' };

const monthOf = (month: string, over: Partial<IWorkerAttendanceMonth> = {}): IWorkerAttendanceMonth => ({
  workerId: 'w-1',
  workerName: 'Hedi Jaziri',
  qualification: 'Manœuvre',
  worksiteId: 'ws-1',
  month,
  days: [
    { date: `${month}-01`, present: true, task: TASK, validated: true },
    { date: `${month}-02`, present: false, task: null, validated: true },
    { date: `${month}-03`, present: true, task: null, validated: false },
  ],
  ...over,
});

/** Only the clock is faked: 10 December 2026, in Tunis. */
const REAL = ['setTimeout', 'setInterval', 'setImmediate', 'clearTimeout', 'clearInterval', 'clearImmediate', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'performance', 'hrtime'] as const;

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  jest.useFakeTimers({ now: new Date('2026-12-10T09:00:00Z'), doNotFake: [...REAL] });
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
  jest.useRealTimers();
});

const open = (locale: string | null = null) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          <MemberScreen workerId="w-1" worksiteId="ws-1" />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );

describe('a worker’s month', () => {
  it('lays the month from Monday, each day as the roll call kept it — a day not recorded said so', () => {
    const cells = monthCells('2026-12', monthOf('2026-12').days);
    // 1 December 2026 is a Tuesday.
    expect(cells[0]).toEqual({ day: null, state: 'blank', pending: false });
    expect(cells.slice(1, 5)).toEqual([
      { day: 1, state: 'present', pending: false },
      { day: 2, state: 'absent', pending: false },
      { day: 3, state: 'present', pending: true },
      { day: 4, state: 'none', pending: false },
    ]);
    expect(cells.filter((cell) => cell.day !== null)).toHaveLength(31);
    expect(presence(monthOf('2026-12').days)).toEqual({ present: 2, pending: 1 });
    expect(monthLabel('2026-02', (key) => translate(Locale.FRENCH, key))).toBe('février 2026');
    expect(monthLabel('2026-12', (key) => translate(Locale.ARABIC, key))).toBe('ديسمبر 2026');
  });

  it('reads this month from the API, as the foreman sees it: days, and no amount', async () => {
    api.onGet(`${BASE}${PATH}`, { params: { month: '2026-12' } }).reply(200, monthOf('2026-12'));
    await open();

    expect(await screen.findByText('Hedi Jaziri')).toBeTruthy();
    expect(screen.getByText('Manœuvre')).toBeTruthy();
    expect(screen.getByText('décembre 2026')).toBeTruthy();
    expect(screen.getByText('2 jours')).toBeTruthy();
    expect(screen.getByText('de présence, dont 1 pas encore validé')).toBeTruthy();
    expect(screen.getByLabelText('1 décembre 2026 : présent')).toBeTruthy();
    expect(screen.getByLabelText('2 décembre 2026 : absent')).toBeTruthy();
    expect(screen.getByLabelText('3 décembre 2026 : présent, pas encore validé')).toBeTruthy();
    expect(screen.getByLabelText('4 décembre 2026 : pas pointé')).toBeTruthy();
    // No right to pay: no amount at all — none computed here.
    expect(screen.queryByText(/DT/)).toBeNull();
    expect(screen.queryByText(/taux/)).toBeNull();
    expect(screen.queryByText('Aperçu — données fictives')).toBeNull();
  });

  it('shows the amount the API gives — and says the days paid by the task are not in it', async () => {
    api.onGet(`${BASE}${PATH}`).reply(200, monthOf('2026-12', { pay: { total: 90_000, daysByTask: 1 } }));
    await open();

    expect(await screen.findByText(dt('90,000 DT'))).toBeTruthy();
    expect(screen.getByText('aux taux de chaque jour')).toBeTruthy();
    expect(screen.getByText('1 jour payé à la tâche, hors de ce montant.')).toBeTruthy();
  });

  it('goes to the month before, and back — never past this month', async () => {
    api.onGet(`${BASE}${PATH}`, { params: { month: '2026-12' } }).reply(200, monthOf('2026-12'));
    api.onGet(`${BASE}${PATH}`, { params: { month: '2026-11' } }).reply(200, monthOf('2026-11', { days: [] }));
    await open();
    await screen.findByText('décembre 2026');
    expect(screen.getByLabelText('Mois suivant, janvier 2027').props.accessibilityState).toMatchObject({ disabled: true });

    await fireEvent.press(screen.getByLabelText('Mois précédent, novembre 2026'));
    expect(await screen.findByText('novembre 2026')).toBeTruthy();
    expect(screen.getByText('0 jour')).toBeTruthy();
    expect(screen.getByLabelText('30 novembre 2026 : pas pointé')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Mois suivant, décembre 2026'));
    expect(await screen.findByText('décembre 2026')).toBeTruthy();
    expect(new Set(api.history.get.filter((call) => call.url === PATH).map((call) => call.params.month))).toEqual(new Set(['2026-12', '2026-11']));
  });

  it('says a worker who is not on this worksite — nothing to try again', async () => {
    api.onGet(`${BASE}${PATH}`).replyOnce(404, { message: 'Worker not found' });
    await open();
    expect(await screen.findByText('Cet ouvrier n’est pas sur ce chantier.')).toBeTruthy();
    expect(screen.queryByText('Réessayer')).toBeNull();
  });

  it('tries again after a failure', async () => {
    api.onGet(`${BASE}${PATH}`).replyOnce(503, {}).onGet(`${BASE}${PATH}`).reply(200, monthOf('2026-12'));
    await open();
    expect(await screen.findByText('La fiche n’a pas pu être lue.')).toBeTruthy();

    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText('Hedi Jaziri')).toBeTruthy();
  });

  it('is read online only, and keeps nothing on the phone', async () => {
    api.onGet(`${BASE}${PATH}`).reply(200, monthOf('2026-12', { pay: { total: 90_000, daysByTask: 0 } }));
    await open();
    await screen.findByText(dt('90,000 DT'));
    expect(await AsyncStorage.getAllKeys()).toEqual([]);
    expect([...mockStore.keys()].filter((key) => !key.startsWith('chantia.session'))).toEqual([]);

    await act(async () => goOffline());
    expect(screen.getByText(/La fiche se lit en ligne\./)).toBeTruthy();
    expect(screen.queryByText('Hedi Jaziri')).toBeNull();
    expect(screen.queryByText(dt('90,000 DT'))).toBeNull();
  });

  it('asks nothing before the session is known', async () => {
    let known: () => void = () => undefined;
    api.onGet(`${BASE}/auth/me`).reply(() => new Promise((resolve) => (known = () => resolve([200, ME]))));
    api.onGet(`${BASE}${PATH}`).reply(200, monthOf('2026-12'));
    await open();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.history.get.filter((call) => call.url === PATH)).toEqual([]);

    await act(async () => known());
    expect(await screen.findByText('Hedi Jaziri')).toBeTruthy();
    expect(api.history.get.filter((call) => call.url === PATH)).toHaveLength(1);
  });

  it('asks nothing of the API without network', async () => {
    goOffline();
    await open();
    expect(await screen.findByText(/La fiche se lit en ligne\./)).toBeTruthy();
    await waitFor(() => expect(api.history.get.some((call) => call.url === '/auth/me')).toBe(true));
    expect(api.history.get.filter((call) => call.url === PATH)).toEqual([]);
  });

  it('reads in Arabic too — the month, the days in their plural forms, the pay, the legend', async () => {
    const days = (count: number, pending: number) =>
      Array.from({ length: count }, (_, index) => ({
        date: `2026-12-${String(index + 1).padStart(2, '0')}`,
        present: true,
        task: null,
        validated: index >= pending,
      }));
    api.onGet(`${BASE}${PATH}`).reply(200, monthOf('2026-12', { days: days(3, 2), pay: { total: 90_000, daysByTask: 11 } }));
    await open('ar');

    expect(await screen.findByText('ديسمبر 2026')).toBeTruthy();
    // 3: « few »; 2: « two »; 11: « many » — the forms Arabic counts by.
    expect(screen.getByText('3 أيام')).toBeTruthy();
    expect(screen.getByText('حضور، منهم يومين مازالو ما تصادقش عليهم')).toBeTruthy();
    expect(screen.getByText(dt('90,000 د.ت'))).toBeTruthy();
    expect(screen.getByText('11 نهار تخلّصو بالمهمة، برّا المبلغ هذا.')).toBeTruthy();
    expect(screen.getByText('حاضر')).toBeTruthy();
    expect(screen.getByLabelText('1 ديسمبر 2026: حاضر، مازال ما تصادقش عليه')).toBeTruthy();
    expect(screen.getByLabelText('الشهر اللي فات، نوفمبر 2026')).toBeTruthy();
    // Not a word of French left.
    expect(screen.queryByText(/jour|présence|Présent|Avant|Après/)).toBeNull();
  });
});
