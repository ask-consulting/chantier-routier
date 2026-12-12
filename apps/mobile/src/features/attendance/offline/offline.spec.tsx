import AsyncStorage from '@react-native-async-storage/async-storage';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { ApiError, Permission, type IAttendanceDay, type IAttendanceEntry } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Text } from 'react-native';
import { apiClient, NetworkError, sessionClient } from '@/shared/api/http-client';
import { isOnline } from '@/shared/api/online';
import { forgetAccount, forgetExpired, keep, MAX_AGE_MS, read, reopen, withinAge, holdAccount } from '@/shared/offline/device-store';
import { pendingWrites, resumeWrites, setPendingWrites, stopWrites } from '@/shared/offline/outbox';
import { SessionProvider, useSession } from '@/features/session/session-provider';
import { fetchMyAccess } from '@/features/session/use-permission';
import MenuScreen from '@/app/(tabs)/menu';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { NotKeptBanner } from '@/shared/offline/not-kept-banner';
import { fillPhone } from '@/test/phone-full';
import { formatDay } from '@/features/journal/model/day';
import { dayOf as siteDayOf } from '@/shared/lib/site-day';
import { siteDay } from '../model/attendance';
import { RollCallScreen } from '../ui/roll-call-screen';
import { merged, nextDue, outcomeOf, retryDelay, fresh, isQueuedTap, type QueuedTap } from './queue';
import { AttendanceQueueProvider } from './queue-provider';
import { DroppedTapsBanner } from '../ui/dropped-banner';
import { acknowledgeDropped, keepDay, keepWorksites, keptDay, keptWorksites, readQueue } from './storage';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
/** An id as the API writes them — a UUID — read from a short name, so the tests stay readable. */
const uuid = (name: string) => `00000000-0000-4000-8000-${[...name].map((char) => char.charCodeAt(0).toString(16).padStart(2, '0')).join('').padStart(12, '0').slice(-12)}`;
const [W1, W2, W8, W9, WB, T1] = ['w1', 'w2', 'w8', 'w9', 'w-of-b', 't1'].map(uuid) as [string, string, string, string, string, string];
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn' };
const WS1 = { id: uuid('ws-1'), code: 'RN7', name: 'RN7 nord', client: 'Ministère', progress: 40, plannedProgress: 50, delayDays: 3 };
// The API asks worksite:read on the worksite as well, for every route under it (PermissionsGuard).
const FOREMAN = [Permission.WORKSITE_READ, Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD, Permission.TIMESHEET_MANAGE];
const grant = (permissions: Permission[]) => ({
  accesses: [{ profileId: 'p1', profileName: 'Chef de chantier', permissions, allWorksites: false, worksiteIds: [WS1.id] }],
});

const entry = (workerId: string, workerName: string, over: Partial<IAttendanceEntry> = {}): IAttendanceEntry => ({
  workerId,
  workerName,
  qualification: 'Manœuvre',
  present: null,
  hours: null,
  taskId: null,
  tasks: [],
  corrections: [],
  ...over,
});
const dayOf = (date: string, entries: IAttendanceEntry[], validatedAt: string | null = null): IAttendanceDay => ({
  worksiteId: WS1.id,
  date,
  validatedAt,
  validatedBy: validatedAt ? 'u1' : null,
  entries,
});

/** Only the clock is faked: the timers stay real, so the requests answer as they do. */
const REAL_TIMERS = ['setTimeout', 'setInterval', 'setImmediate', 'clearTimeout', 'clearInterval', 'clearImmediate', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'performance', 'hrtime'] as const;
const clockAt = (now: Date) => jest.useFakeTimers({ now, doNotFake: [...REAL_TIMERS] });

const tap = (over: Partial<QueuedTap> = {}): QueuedTap => ({
  worksiteId: WS1.id,
  date: '2026-12-04',
  workerId: W1,
  present: true,
  queuedAt: 1_000,
  attempts: 0,
  nextTryAt: 1_000,
  ...over,
});

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  setPendingWrites('attendance', 0);
  resumeWrites();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  reopen(ME.id);
});
afterEach(() => {
  api.restore();
  renewals.restore();
  jest.useRealTimers();
});

describe('the queue of taps', () => {
  it('sends the last state per worker and day: five taps on the same person are one', () => {
    let queue: QueuedTap[] = [];
    for (const [at, present] of [[1, true], [2, false], [3, true], [4, false], [5, true]] as const) {
      queue = merged(queue, { worksiteId: 'ws', date: '2026-12-04', workerId: W1, present, queuedAt: at });
    }
    queue = merged(queue, { worksiteId: 'ws', date: '2026-12-04', workerId: W2, present: false, queuedAt: 6 });
    expect(queue.map(({ workerId, present }) => [workerId, present])).toEqual([
      [W1, true],
      [W2, false],
    ]);
    // Another day of the same person is another request.
    expect(merged(queue, { worksiteId: 'ws', date: '2026-12-05', workerId: W1, present: false, queuedAt: 7 })).toHaveLength(3);
  });

  it('starts a new tap afresh, a refused one included', () => {
    const queue = [tap({ refused: 'non', attempts: 3, nextTryAt: 99_999 })];
    expect(merged(queue, { worksiteId: WS1.id, date: '2026-12-04', workerId: W1, present: false, queuedAt: 2_000 })).toEqual([
      { worksiteId: WS1.id, date: '2026-12-04', workerId: W1, present: false, queuedAt: 2_000, attempts: 0, nextTryAt: 2_000 },
    ]);
  });

  it('waits longer after each failure, five minutes at most', () => {
    expect([1, 2, 3, 4, 10].map(retryDelay)).toEqual([5_000, 10_000, 20_000, 40_000, 300_000]);
  });

  it('sends in order, skips the refused and the waiting, forgets what is older than seven days', () => {
    const queue = [tap({ workerId: 'a', refused: 'non' }), tap({ workerId: 'b', attempts: 1, nextTryAt: 5_000 }), tap({ workerId: 'c' })];
    expect(nextDue(queue, 2_000)?.workerId).toBe('c');
    expect(nextDue(queue, 6_000)?.workerId).toBe('b');
    expect(fresh([tap({ queuedAt: 0 }), tap({ queuedAt: 10 })], MAX_AGE_MS + 5).map((queued) => queued.queuedAt)).toEqual([10]);
  });

  it('tells a retry from the session’s end and from a refusal', () => {
    expect(outcomeOf(new NetworkError(false))).toEqual({ kind: 'retry' });
    expect(outcomeOf(new NetworkError(true))).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(503, 'x'))).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(429, 'x'))).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(401, 'x'))).toEqual({ kind: 'session' });
    expect(outcomeOf(new ApiError(403, 'x'))).toEqual({ kind: 'refused', message: 'attendance.errors.notEditable' });
  });
});

describe('what is read back', () => {
  it('keeps a date to come — the clock set back since — and throws away only an old one or no date', () => {
    const now = 10 * MAX_AGE_MS;
    expect(withinAge(now, now)).toBe(true);
    expect(withinAge(now - MAX_AGE_MS, now)).toBe(true);
    expect(withinAge(now - MAX_AGE_MS - 1, now)).toBe(false);
    expect(withinAge(now + 1, now)).toBe(true);
    expect(withinAge(now + 30 * MAX_AGE_MS, now)).toBe(true);
    expect(withinAge(Number.POSITIVE_INFINITY, now)).toBe(false);
    expect(withinAge(Number.NaN, now)).toBe(false);
    expect(withinAge('1000', now)).toBe(false);
    // A tap's age counts from when it was made: one made before the clock went back a minute stays, dated now.
    const kept = fresh([tap({ queuedAt: now + 60_000, nextTryAt: now + 60_000 }), tap({ workerId: W2, queuedAt: now - 1 }), tap({ workerId: W2, queuedAt: now - MAX_AGE_MS - 1 })], now);
    expect(kept.map((queued) => queued.workerId)).toEqual([W1, W2]);
    expect(kept[0]).toMatchObject({ queuedAt: now, nextTryAt: now + 60_000 });
  });

  it('keeps only the taps this app writes — ids as UUIDs — never sends another shape', () => {
    expect(isQueuedTap(tap())).toBe(true);
    expect(isQueuedTap(tap({ taskId: T1, refused: 'Refusé.' }))).toBe(true);
    // A UUID as the API takes it: any case.
    expect(isQueuedTap(tap({ workerId: W1.toUpperCase() }))).toBe(true);
    for (const wrong of [
      null,
      'tap',
      { ...tap(), present: 'yes' },
      { ...tap(), date: '04/12/2026' },
      { ...tap(), workerId: '' },
      { ...tap(), workerId: 'w1' },
      { ...tap(), worksiteId: 'ws-1' },
      { ...tap(), workerId: `${W1}x` },
      { ...tap(), taskId: 'bordures' },
      { ...tap(), worksiteId: 7 },
      { ...tap(), taskId: null },
      { ...tap(), queuedAt: '1000' },
      { ...tap(), attempts: -1 },
      { ...tap(), nextTryAt: Number.POSITIVE_INFINITY },
      { ...tap(), refused: 403 },
    ]) {
      expect(isQueuedTap(wrong)).toBe(false);
    }
  });

  it('reads back the queue without what is malformed; one dated to come, the clock set back, kept and brought back to now', async () => {
    const now = Date.now();
    await keep(ME.id, 'attendance.queue', [tap({ queuedAt: now, nextTryAt: now }), { ...tap({ workerId: W8, queuedAt: now, nextTryAt: now }), present: 'yes' }, tap({ workerId: W9, queuedAt: now + 3_600_000, nextTryAt: now + 3_600_000 })], now);
    const read = (await readQueue(ME.id, now)).queue;
    expect(read.map((queued) => queued.workerId)).toEqual([W1, W9]);
    expect(read[1]).toMatchObject({ queuedAt: now, nextTryAt: now });

    // The whole store written before the clock went back: kept too.
    await keep(ME.id, 'attendance.queue', [tap({ queuedAt: now, nextTryAt: now })], now + 3_600_000);
    expect((await readQueue(ME.id, now)).queue).toHaveLength(1);
  });
});

describe('the network', () => {
  it('is there only when connected and not known to be cut off — a captive portal is not', () => {
    expect(isOnline({ isConnected: true, isInternetReachable: true })).toBe(true);
    expect(isOnline({ isConnected: true, isInternetReachable: null })).toBe(true);
    expect(isOnline({ isConnected: true, isInternetReachable: false })).toBe(false);
    expect(isOnline({ isConnected: false, isInternetReachable: null })).toBe(false);
    expect(isOnline({ isConnected: null, isInternetReachable: null })).toBe(false);
  });
});

describe('what the phone keeps', () => {
  it('keeps under the account: another account never reads it', async () => {
    await keep('u1', 'access', { a: 1 }, 1_000);
    expect((await read('u1', 'access', 2_000))?.value).toEqual({ a: 1 });
    expect(await read('u2', 'access', 2_000)).toBeNull();
    expect((await AsyncStorage.getAllKeys()).every((key) => key.startsWith('chantia.device.u1.'))).toBe(true);
  });

  it('throws away what is older than seven days, on read and at start-up', async () => {
    await keep('u1', 'attendance.queue', 1, 0);
    await keep('u2', 'attendance.queue', 2, 0);
    await keep('u1', 'journal.queue', 3, MAX_AGE_MS);
    expect(await read('u1', 'attendance.queue', MAX_AGE_MS + 1)).toBeNull();
    await forgetExpired(MAX_AGE_MS + 1);
    expect(await AsyncStorage.getAllKeys()).toEqual(['chantia.device.u1.journal.queue']);
  });

  it('forgets one account whole, and a late write for it brings nothing back until it signs in again', async () => {
    await keep('u1', 'expenses.queue', 1);
    await keep('u2', 'expenses.queue', 2);
    await forgetAccount('u1');
    await keep('u1', 'hse.queue', 3);
    expect(await AsyncStorage.getAllKeys()).toEqual(['chantia.device.u2.expenses.queue']);
    reopen('u1');
    await keep('u1', 'deliveries.queue', 4);
    expect(await read('u1', 'deliveries.queue')).not.toBeNull();
  });

  it('keeps the least: no hours, no corrections, no figures of a worksite, no names in the rights', async () => {
    const day = dayOf('2026-12-04', [
      entry(W1, 'Hedi Jaziri', {
        present: true,
        hours: 8,
        taskId: T1,
        tasks: [{ id: T1, label: 'Bordures' }],
        corrections: [{ id: 'c', correctedById: 'u9', correctedBy: 'x@b.tn', correctedAt: 'z', reason: 'r', before: { present: false, hours: 0, taskId: null }, after: { present: true, hours: 8, taskId: T1 } }],
      }),
    ]);
    expect(keptDay(day)).toEqual({
      worksiteId: WS1.id,
      date: '2026-12-04',
      validatedAt: null,
      entries: [{ workerId: W1, workerName: 'Hedi Jaziri', qualification: 'Manœuvre', present: true, taskId: T1, tasks: [{ id: T1, label: 'Bordures' }] }],
    });
    expect(keptWorksites([WS1 as never])).toEqual([{ id: WS1.id, code: 'RN7', name: 'RN7 nord' }]);

    api.onGet(`${BASE}/me/access`).reply(200, grant(FOREMAN));
    holdAccount('u1');
    await fetchMyAccess('u1');
    expect(JSON.parse((await AsyncStorage.getItem('chantia.device.u1.access'))!).value).toEqual({
      accesses: [{ permissions: FOREMAN, allWorksites: false, worksiteIds: [WS1.id] }],
    });
  });
});

/** The screen, signed in as the account, inside the queue. */
async function open() {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <AttendanceQueueProvider>
          <I18nProvider accountLocale="fr" known>
            <NotKeptBanner />
            <RollCallScreen />
          </I18nProvider>
        </AttendanceQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  return queries;
}

const puts = () => api.history.put.map((call) => ({ url: call.url, body: JSON.parse(call.data as string) as Record<string, unknown> }));

function answers(date: string, entries: IAttendanceEntry[]) {
  api.onGet(`${BASE}/me/access`).reply(200, grant(FOREMAN));
  api.onGet(`${BASE}/my-worksites`).reply(200, [WS1]);
  api.onGet(`${BASE}/worksites/${WS1.id}/attendance/${date}`).reply(200, dayOf(date, entries));
}

describe('the roll call without network', () => {
  it('keeps the taps on the phone, says so, and sends the last one per person when the network comes back', async () => {
    const today = siteDay();
    answers(today, [entry(W1, 'Hedi Jaziri'), entry(W2, 'Sami Gharbi')]);
    api.onPut(new RegExp(`/attendance/${today}/workers/`)).reply((config) => {
      const body = JSON.parse(config.data as string) as { present: boolean };
      return [200, dayOf(today, [entry(W1, 'Hedi Jaziri', { present: body.present, hours: 8 }), entry(W2, 'Sami Gharbi')])];
    });
    await open();
    await screen.findByText('0 / 2');

    await act(async () => goOffline());
    for (let n = 0; n < 5; n += 1) {
      await fireEvent.press(screen.getByLabelText(/^Hedi Jaziri, /));
    }

    expect(screen.getByLabelText('Hedi Jaziri, présent, en attente d’envoi')).toBeTruthy();
    expect(screen.getByText(/1 pointage en attente d’envoi : il partira au retour du réseau\./)).toBeTruthy();
    expect(screen.getByText('La validation se fait en ligne : elle verrouille le jour.')).toBeTruthy();
    expect(pendingWrites()).toBe(1);
    expect(api.history.put).toHaveLength(0);
    expect((await readQueue(ME.id)).queue).toHaveLength(1);

    await act(async () => goOnline());

    await waitFor(() => expect(puts()).toEqual([{ url: `/worksites/${WS1.id}/attendance/${today}/workers/${W1}`, body: { present: true } }]));
    await waitFor(() => expect(screen.getByLabelText('Hedi Jaziri, présent')).toBeTruthy());
    expect(pendingWrites()).toBe(0);
    expect((await readQueue(ME.id)).queue).toEqual([]);
  });

  it('the phone full: said above the screen, and gone once a later tap is written', async () => {
    answers(siteDay(), [entry(W1, 'Hedi Jaziri'), entry(W2, 'Sami Gharbi')]);
    await open();
    await screen.findByText('0 / 2');
    await act(async () => goOffline());
    const free = fillPhone();
    try {
      await fireEvent.press(screen.getByLabelText(/^Hedi Jaziri, /));
      expect(await screen.findByText(/^Le téléphone n’a pas pu garder vos dernières saisies/)).toBeTruthy();
    } finally {
      free();
    }
    await fireEvent.press(screen.getByLabelText(/^Sami Gharbi, /));
    await waitFor(() => expect(screen.queryByText(/^Le téléphone n’a pas pu garder/)).toBeNull());
    expect((await readQueue(ME.id)).queue).toHaveLength(2);
  });

  it('two taps written at once: the last write asked is said, not the last one answered', async () => {
    answers(siteDay(), [entry(W1, 'Hedi Jaziri'), entry(W2, 'Sami Gharbi')]);
    await open();
    await screen.findByText('0 / 2');
    await act(async () => goOffline());
    const setItem = AsyncStorage.setItem;
    const writes: { keep(): void; refuse(): void }[] = [];
    AsyncStorage.setItem = () => new Promise<void>((resolve, reject) => writes.push({ keep: resolve, refuse: () => reject(new Error('full')) }));
    try {
      await fireEvent.press(screen.getByLabelText(/^Hedi Jaziri, /));
      await fireEvent.press(screen.getByLabelText(/^Sami Gharbi, /));
      expect(writes).toHaveLength(2);
      await act(async () => writes[1]!.keep());
      await act(async () => writes[0]!.refuse());
      expect(screen.queryByText(/^Le téléphone n’a pas pu garder/)).toBeNull();
    } finally {
      AsyncStorage.setItem = setItem;
    }
  });

  it('the phone full, then the account left: nothing said to the next one', async () => {
    answers(siteDay(), [entry(W1, 'Hedi Jaziri')]);
    await open();
    await screen.findByText('0 / 1');
    await act(async () => goOffline());
    const free = fillPhone();
    try {
      await fireEvent.press(screen.getByLabelText(/^Hedi Jaziri, /));
      expect(await screen.findByText(/^Le téléphone n’a pas pu garder/)).toBeTruthy();
      await screen.unmount();
    } finally {
      free();
    }
    await render(
      <I18nProvider accountLocale="fr" known>
        <NotKeptBanner />
      </I18nProvider>,
    );
    expect(screen.queryByText(/^Le téléphone n’a pas pu garder/)).toBeNull();
  });

  it('says the day the list was read when it was not today', async () => {
    const today = siteDay();
    const yesterday = Date.now() - 86_400_000;
    // Read just before midnight, shown after it: kept with yesterday's clock.
    const clock = jest.spyOn(Date, 'now').mockReturnValue(yesterday);
    await keepWorksites(ME.id, [WS1 as never]);
    await keepDay(ME.id, dayOf(today, [entry(W1, 'Hedi Jaziri', { present: true, hours: 8 })]));
    clock.mockRestore();
    await keep(ME.id, 'access', { accesses: [{ permissions: FOREMAN, allWorksites: false, worksiteIds: [WS1.id] }] });
    api.onGet(`${BASE}/me/access`).networkError();
    api.onGet(`${BASE}/my-worksites`).networkError();
    api.onGet(new RegExp('/attendance/')).networkError();
    await open();

    expect(await screen.findByText('1 / 1')).toBeTruthy();
    expect(screen.getByText(new RegExp(`Liste lue le ${formatDay(siteDayOf(new Date(yesterday), 0), 'fr')} à \\d\\d:\\d\\d\\.`))).toBeTruthy();
  });

  it('shows the list last read when the API cannot be reached, and when it was read', async () => {
    const today = siteDay();
    // What an earlier visit kept on the phone.
    await keepWorksites(ME.id, [WS1 as never]);
    await keepDay(ME.id, dayOf(today, [entry(W1, 'Hedi Jaziri', { present: true, hours: 8 })]));
    await keep(ME.id, 'access', { accesses: [{ permissions: FOREMAN, allWorksites: false, worksiteIds: [WS1.id] }] });
    // No network for the API this time.
    api.onGet(`${BASE}/me/access`).networkError();
    api.onGet(`${BASE}/my-worksites`).networkError();
    api.onGet(new RegExp('/attendance/')).networkError();
    await open();

    expect(await screen.findByText('1 / 1')).toBeTruthy();
    expect(screen.getByText(/Liste lue à \d\d:\d\d\./)).toBeTruthy();
    // The rights read before still let the foreman tap.
    expect(screen.getByLabelText('Hedi Jaziri, présent').props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('sends a tap made at 23:59 for its own day, even when the network comes back the next morning', async () => {
    clockAt(new Date('2026-12-04T22:59:00Z'));
    answers('2026-12-04', [entry(W1, 'Hedi Jaziri')]);
    api.onGet(`${BASE}/worksites/${WS1.id}/attendance/2026-12-05`).reply(200, dayOf('2026-12-05', [entry(W1, 'Hedi Jaziri')]));
    api.onPut(new RegExp(`/workers/${W1}`)).reply(200, dayOf('2026-12-04', [entry(W1, 'Hedi Jaziri', { present: true, hours: 8 })]));
    await open();
    await screen.findByText(/vendredi 4 décembre/);

    await act(async () => goOffline());
    await fireEvent.press(screen.getByLabelText('Hedi Jaziri, pas encore pointé'));
    jest.setSystemTime(new Date('2026-12-05T06:30:00Z'));
    await act(async () => goOnline());

    await waitFor(() => expect(puts().map((call) => call.url)).toEqual([`/worksites/${WS1.id}/attendance/2026-12-04/workers/${W1}`]));
  });

  it('tries again after a server error, later; says a refusal on the row and does not send it again', async () => {
    const start = new Date();
    clockAt(start);
    const today = siteDay();
    answers(today, [entry(W1, 'Hedi Jaziri'), entry(W2, 'Sami Gharbi')]);
    api.onPut(new RegExp(`/workers/${W1}`)).replyOnce(503, {}).onPut(new RegExp(`/workers/${W1}`)).reply(200, dayOf(today, [entry(W1, 'Hedi Jaziri', { present: true, hours: 8 }), entry(W2, 'Sami Gharbi')]));
    api.onPut(new RegExp(`/workers/${W2}`)).reply(403, { message: 'This day was validated' });
    await open();
    await screen.findByText('0 / 2');

    await fireEvent.press(screen.getByLabelText('Sami Gharbi, pas encore pointé'));
    expect(await screen.findByText('Ce pointage n’est pas modifiable depuis votre compte.')).toBeTruthy();
    expect(screen.getByLabelText('Sami Gharbi, pas encore pointé')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Hedi Jaziri, pas encore pointé'));
    await waitFor(() => expect(api.history.put.filter((call) => call.url?.endsWith(`/${W1}`))).toHaveLength(1));
    expect(screen.getByLabelText('Hedi Jaziri, présent, en attente d’envoi')).toBeTruthy();

    // Before its wait is over, the network coming back sends nothing.
    await act(async () => goOffline());
    await act(async () => goOnline());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.history.put.filter((call) => call.url?.endsWith(`/${W1}`))).toHaveLength(1);
    // Five seconds later, it goes.
    jest.setSystemTime(new Date(start.getTime() + 5_100));
    await act(async () => goOffline());
    await act(async () => goOnline());
    await waitFor(() => expect(screen.getByLabelText('Hedi Jaziri, présent')).toBeTruthy());
    expect(api.history.put.filter((call) => call.url?.endsWith(`/${W1}`))).toHaveLength(2);
    // The refused one was sent once, never again.
    expect(api.history.put.filter((call) => call.url?.endsWith(`/${W2}`))).toHaveLength(1);
  });

  it('never shows nor sends what another account left on the phone', async () => {
    const today = siteDay();
    await keep('u2', 'attendance.queue', [tap({ date: today, queuedAt: Date.now(), nextTryAt: Date.now() })]);
    answers(today, [entry(W1, 'Hedi Jaziri')]);
    await open();
    await screen.findByText('0 / 1');
    expect(screen.queryByText(/en attente d’envoi/)).toBeNull();
    expect(api.history.put).toHaveLength(0);
    expect(pendingWrites()).toBe(0);
  });

  it('corrects a validated day online only', async () => {
    const today = siteDay();
    api.onGet(`${BASE}/me/access`).reply(200, grant([...FOREMAN, Permission.TIMESHEET_CORRECT]));
    api.onGet(`${BASE}/my-worksites`).reply(200, [WS1]);
    api.onGet(`${BASE}/worksites/${WS1.id}/attendance/${today}`).reply(200, dayOf(today, [entry(W1, 'Hedi Jaziri', { present: false, hours: 0 })], '2026-12-05T08:00:00Z'));
    await open();
    await screen.findByText(/Touchez une personne pour corriger/);

    await act(async () => goOffline());
    expect(screen.getByText(/La correction se fait en ligne\./)).toBeTruthy();
    expect(screen.getByLabelText('Hedi Jaziri, absent').props.accessibilityState).toMatchObject({ disabled: true });
  });
});

describe('leaving with taps not sent', () => {
  function Status() {
    const { status } = useSession();
    return <Text>{status}</Text>;
  }

  it('asks before signing out, then signs out — and tells whose account ended', async () => {
    renewals.onPost(`${BASE}/auth/logout`).reply(204);
    api.onGet(`${BASE}/auth/accounts`).reply(200, []);
    const onEnded = jest.fn();
    const queries = new QueryClient();
    await render(
      <QueryClientProvider client={queries}>
        <SessionProvider onEnded={onEnded}>
          <Status />
          <I18nProvider accountLocale={null} known>
            <MenuScreen />
          </I18nProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    await screen.findByText('signed-in');
    await act(async () => setPendingWrites('attendance', 2));

    await fireEvent.press(screen.getByText('Se déconnecter'));
    expect(screen.getByText(/2 enregistrements \(pointage, réception\) ne sont pas encore envoyés : ils seront perdus si vous vous déconnectez maintenant\./)).toBeTruthy();
    expect(renewals.history.post.filter((call) => call.url === '/auth/logout')).toHaveLength(0);

    await fireEvent.press(screen.getByText('Se déconnecter quand même'));
    await waitFor(() => expect(onEnded).toHaveBeenCalledWith('signed-out', ME.id));
  });
});

describe('leaving the account stops the sends first', () => {
  const B = { ...ME, id: 'u2', firstName: 'Amel (Sfax)' };

  function Leave() {
    const { user, switchAccount } = useSession();
    return (
      <>
        <Text>{user?.id ?? 'nobody'}</Text>
        <Text onPress={() => void switchAccount('a2').catch(() => undefined)}>Passer à B</Text>
      </>
    );
  }

  /** Account A's queue, with a first send held until `release`; every send's bearer noted. */
  async function sending(count: number) {
    const today = siteDay();
    const now = Date.now();
    await keep(
      ME.id,
      'attendance.queue',
      Array.from({ length: count }, (_, index) => tap({ date: today, workerId: uuid(`w${index}`), queuedAt: now, nextTryAt: now })),
    );
    const bearers: string[] = [];
    const sent: string[] = [];
    let release: () => void = () => undefined;
    api.onPut(new RegExp('/workers/')).reply((config) => {
      bearers.push(String(config.headers?.Authorization));
      sent.push(`${String(config.url?.split('/').pop())} ${String(config.headers?.Authorization)}`);
      const day: [number, IAttendanceDay] = [200, dayOf(today, [])];
      return bearers.length === 1 ? new Promise((resolve) => (release = () => resolve(day))) : day;
    });
    await render(
      <QueryClientProvider client={new QueryClient()}>
        <SessionProvider onLeaving={stopWrites} onStayed={resumeWrites}>
          <AttendanceQueueProvider>
            <Leave />
          </AttendanceQueueProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(bearers).toHaveLength(1));
    return { bearers, sent, release: () => release() };
  }

  it('never sends a tap of one account with the next one’s token', async () => {
    const { sent, release } = await sending(8);
    // B has a tap of its own waiting on the phone.
    const now = Date.now();
    await keep(B.id, 'attendance.queue', [tap({ date: siteDay(), workerId: WB, queuedAt: now, nextTryAt: now })]);
    // The switch is under way; its answer, B's token, comes later.
    let switched: () => void = () => undefined;
    renewals.onPost(`${BASE}/auth/switch`).reply(
      () => new Promise((resolve) => (switched = () => resolve([200, { accessToken: 'access-B', refreshToken: 'refresh-B', expiresIn: 300, user: B, currency: 'TND' }]))),
    );

    await fireEvent.press(screen.getByText('Passer à B'));
    await act(async () => release());
    await act(async () => switched());
    await screen.findByText('u2');

    // B's own tap leaves, with B's token: the sends resumed under the new account.
    await waitFor(() => expect(sent).toContain(`${WB} Bearer access-B`));
    // None of A's ever did.
    expect(sent.filter((call) => call.endsWith('access-B') && !call.startsWith(WB))).toEqual([]);
    expect(sent.filter((call) => call.endsWith('access-1')).length).toBeLessThan(8);
  });

  it('sends them again, with the same token, when the switch fails', async () => {
    const { bearers, release } = await sending(3);
    renewals.onPost(`${BASE}/auth/switch`).networkError();

    await fireEvent.press(screen.getByText('Passer à B'));
    await act(async () => release());

    await waitFor(() => expect(pendingWrites()).toBe(0));
    expect(screen.getByText('u1')).toBeTruthy();
    expect(new Set(bearers)).toEqual(new Set(['Bearer access-1']));
    expect((await readQueue(ME.id)).queue).toEqual([]);
  });
});

describe('taps given up past seven days', () => {
  const WEEK = MAX_AGE_MS;
  const ONE = '1 pointage de plus de 7 jours n’a pas pu être envoyé : il a été retiré du téléphone. Vérifiez cette journée avec le bureau.';

  it('counts what was never answered, once, and forgets the count when read — a refused tap was already said', async () => {
    const now = 10 * WEEK;
    const old = now - WEEK - 1;
    await keep(
      ME.id,
      'attendance.queue',
      [
        tap({ queuedAt: old, nextTryAt: old }),
        tap({ workerId: W2, queuedAt: old, nextTryAt: old, refused: 'Ouvrier sorti du chantier.' }),
        tap({ workerId: W8, queuedAt: now - 1, nextTryAt: now - 1 }),
      ],
      now - 1,
    );

    const read = await readQueue(ME.id, now);
    expect(read.queue.map((queued) => queued.workerId)).toEqual([W8]);
    expect(read.dropped).toBe(1);
    // Gone from the queue, counted once: read again, still one.
    expect(await readQueue(ME.id, now)).toEqual({ queue: read.queue, dropped: 1 });

    // The same worker's same day, tapped again and given up again: still one day to check.
    await keep(ME.id, 'attendance.queue', [tap({ queuedAt: old - 1, nextTryAt: old - 1 })], now - 1);
    expect((await readQueue(ME.id, now)).dropped).toBe(1);

    await acknowledgeDropped(ME.id);
    expect((await readQueue(ME.id, now)).dropped).toBe(0);
  });

  it('counts the taps of a queue gone whole for age — the app not opened for a week', async () => {
    const then = 10 * WEEK;
    await keep(ME.id, 'attendance.queue', [tap({ queuedAt: then, nextTryAt: then }), tap({ workerId: W2, queuedAt: then, nextTryAt: then })], then);
    await forgetExpired(then + WEEK + 1);
    expect(await readQueue(ME.id, then + WEEK + 1)).toEqual({ queue: [], dropped: 2 });
  });

  it('says it above any screen until read, then no more', async () => {
    const now = Date.now();
    await keep(ME.id, 'attendance.queue', [tap({ queuedAt: now - WEEK - 60_000, nextTryAt: now - WEEK - 60_000 })], now - 60_000);
    api.onGet(`${BASE}/me/access`).reply(200, grant(FOREMAN));
    const shown = () =>
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <SessionProvider>
            <AttendanceQueueProvider>
              <I18nProvider accountLocale={null} known>
                <DroppedTapsBanner />
                <Text>Autre écran</Text>
              </I18nProvider>
            </AttendanceQueueProvider>
          </SessionProvider>
        </QueryClientProvider>,
      );

    const first = await shown();
    expect(await screen.findByText(ONE)).toBeTruthy();
    expect(api.history.put).toHaveLength(0);
    // Not read yet: said again on the next opening.
    await first.unmount();
    const second = await shown();
    await fireEvent.press(await screen.findByText('Compris'));
    expect(screen.queryByText(/de plus de 7 jours/)).toBeNull();
    await second.unmount();
    await shown();
    await screen.findByText('Autre écran');
    // Time for the queue to be read back: a count left behind would show by then.
    await act(() => new Promise((done) => setTimeout(done, 100)));
    expect(screen.queryByText(/de plus de 7 jours/)).toBeNull();
  });
});
