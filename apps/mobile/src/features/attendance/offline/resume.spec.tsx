import { useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Permission, type IAttendanceDay, type IAttendanceEntry } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { reopen } from '@/shared/offline/device-store';
import { pendingWrites, resumeWrites, setPendingWrites } from '@/shared/offline/outbox';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { siteDay } from '../model/attendance';
import { RollCallScreen } from '../ui/roll-call-screen';
import { AttendanceQueueProvider, useAttendanceQueue } from './queue-provider';
import { readQueue } from './storage';

/**
 * The roll call's taps, end to end on the real screen, through the session
 * and the queue (the tech lead's list): an access token run out in the middle
 * of the sends, the session over in the middle of them, the app killed with a
 * tap on its way. Whatever happens: no tap lost, each sent once, in order.
 */
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const uuid = (name: string) => `00000000-0000-4000-8000-${[...name].map((char) => char.charCodeAt(0).toString(16).padStart(2, '0')).join('').padStart(12, '0').slice(-12)}`;
const [W1, W2] = ['w1', 'w2'].map(uuid) as [string, string];
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn' };
const WS1 = { id: uuid('ws-1'), code: 'RN7', name: 'RN7 nord', client: 'Ministère', progress: 40, plannedProgress: 50, delayDays: 3 };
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
const dayOf = (date: string, entries: IAttendanceEntry[]): IAttendanceDay => ({ worksiteId: WS1.id, date, validatedAt: null, validatedBy: null, entries });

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
  renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  reopen(ME.id);
  arrived = [];
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

const today = siteDay();
const ROSTER = [entry(W1, 'Hedi Jaziri'), entry(W2, 'Sami Gharbi')];
function answers() {
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef de chantier', permissions: [Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD], allWorksites: false, worksiteIds: [WS1.id] }] });
  api.onGet(`${BASE}/my-worksites`).reply(200, [WS1]);
  api.onGet(`${BASE}/worksites/${WS1.id}/attendance/${today}`).reply(200, dayOf(today, ROSTER));
}

/** Whether the queue is still sending, as the app sees it. */
const queue = { sending: false };
function Sending() {
  const { sending } = useAttendanceQueue();
  useEffect(() => {
    queue.sending = sending;
  }, [sending]);
  return null;
}

/**
 * The drain run to its end — nothing on its way, nothing left to try now —
 * before counting the sends: a send too many is then seen, never missed by a
 * wait that happened to be too short.
 */
const drained = () => waitFor(() => expect(queue.sending).toBe(false));

/** The app: the session, the queue, the roll call. */
async function launch() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <AttendanceQueueProvider>
          <Sending />
          <I18nProvider accountLocale="fr" known>
            <RollCallScreen />
          </I18nProvider>
        </AttendanceQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

/**
 * Each PUT that reached the API: which worker, which state, with which
 * bearer — noted as it arrives (the mock's history holds the request object,
 * which a renewal changes before sending it again).
 */
let arrived: string[] = [];
const sends = () => arrived;
const noted =
  (answer: (config: { data?: string; url?: string }) => [number, unknown?] | Promise<[number, unknown?]>) =>
  (config: { data?: string; url?: string; headers?: unknown }) => {
    const headers = config.headers as { Authorization?: string } | undefined;
    arrived.push(`${String(config.url?.split('/').pop())} ${String((JSON.parse(config.data ?? '{}') as { present: boolean }).present)} ${String(headers?.Authorization)}`);
    return answer(config);
  };
const ok = (config: { data?: string; url?: string }) => {
  const present = (JSON.parse(config.data ?? '{}') as { present: boolean }).present;
  const worker = config.url?.split('/').pop();
  return [200, dayOf(today, ROSTER.map((one) => (one.workerId === worker ? { ...one, present, hours: 8 } : one)))] as [number, IAttendanceDay];
};

/** Two taps made without network, then the network back. */
async function twoTapsOffline() {
  await screen.findByText('0 / 2');
  await act(async () => goOffline());
  await fireEvent.press(screen.getByLabelText(/^Hedi Jaziri, /));
  await fireEvent.press(screen.getByLabelText(/^Sami Gharbi, /));
  expect(pendingWrites()).toBe(2);
}

describe('the roll call’s taps, taken up again', () => {
  it('the access token run out in the middle of the sends: renewed once, the tap sent again with the new one — each tap reaches the API once', async () => {
    answers();
    let first = true;
    api.onPut(/\/workers\//).reply(
      noted((config) => {
        if (first) {
          first = false;
          return [401];
        }
        return ok(config);
      }),
    );
    renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, { accessToken: 'access-2', refreshToken: 'refresh-2', expiresIn: 300 });
    const view = await launch();
    await twoTapsOffline();

    await act(async () => goOnline());
    await waitFor(() => expect(pendingWrites()).toBe(0));
    await drained();
    // The 401 was the token, not the tap: answered once it was renewed.
    expect(sends()).toEqual([`${W1} true Bearer access-1`, `${W1} true Bearer access-2`, `${W2} true Bearer access-2`]);
    expect((await readQueue(ME.id)).queue).toEqual([]);
    await view.unmount();
  });

  it('the session over in the middle of the sends: the taps stay, untouched, for the account — and leave once it is back, each once, in order', async () => {
    answers();
    api.onPut(/\/workers\//).reply(noted(() => [401]));
    // Renewing fails: the session is truly over.
    renewals.onPost(`${BASE}/auth/refresh`).reply(401);
    const ended = await launch();
    await twoTapsOffline();

    await act(async () => goOnline());
    await waitFor(() => expect(sends()).toEqual([`${W1} true Bearer access-1`]));
    await drained();
    // Neither refused nor tried later: kept as they were, the second never sent.
    expect(sends()).toHaveLength(1);
    const kept = (await readQueue(ME.id)).queue;
    expect(kept.map((one) => [one.workerId, one.present, one.attempts])).toEqual([
      [W1, true, 0],
      [W2, true, 0],
    ]);
    await ended.unmount();

    // Signed in again, the same account.
    arrived = [];
    api.onPut(/\/workers\//).reply(noted(ok));
    renewals.reset();
    renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-3', refreshToken: 'refresh-3', expiresIn: 300 });
    mockStore.set('chantia.session.refresh', 'refresh-again');
    resumeWrites();
    reopen(ME.id);
    const back = await launch();
    await waitFor(() => expect(sends()).toEqual([`${W1} true Bearer access-3`, `${W2} true Bearer access-3`]));
    await waitFor(async () => expect((await readQueue(ME.id)).queue).toEqual([]));
    await back.unmount();
  });

  it('the app killed with a tap on its way: started again, the same state goes again, once — the API puts it, it does not add it', async () => {
    answers();
    api.onPut(/\/workers\//).reply(noted(() => new Promise(() => undefined)));
    const killed = await launch();
    await screen.findByText('0 / 2');
    await fireEvent.press(screen.getByLabelText(/^Hedi Jaziri, /));
    await waitFor(() => expect(sends()).toEqual([`${W1} true Bearer access-1`]));
    // A send on its way: the queue says so, and waiting for its end would wait.
    expect(queue.sending).toBe(true);
    await killed.unmount();
    expect((await readQueue(ME.id)).queue.map((one) => one.workerId)).toEqual([W1]);

    arrived = [];
    api.onPut(/\/workers\//).reply(noted(ok));
    renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-4', refreshToken: 'refresh-4', expiresIn: 300 });
    const again = await launch();
    await waitFor(() => expect(sends()).toEqual([`${W1} true Bearer access-4`]));
    await waitFor(async () => expect((await readQueue(ME.id)).queue).toEqual([]));
    await drained();
    expect(sends()).toHaveLength(1);
    await again.unmount();
  });
});
