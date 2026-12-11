import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { Permission, type IAttendanceDay, type IAttendanceEntry, type IMyWorksite, daysBefore, likeYesterday } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { reopen } from '@/shared/offline/device-store';
import { resumeWrites, setPendingWrites } from '@/shared/offline/outbox';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { AttendanceQueueProvider, useAttendanceQueue } from './offline/queue-provider';
import { Text } from 'react-native';
import { keepDay, keepWorksites, keptDay, readQueue } from './offline/storage';
import { RollCallScreen } from './ui/roll-call-screen';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const uuid = (name: string) => `00000000-0000-4000-8000-${[...name].map((char) => char.charCodeAt(0).toString(16).padStart(2, '0')).join('').padStart(12, '0').slice(-12)}`;
const [W1, W2, W3, W4, T1, T2] = ['w1', 'w2', 'w3', 'w4', 't1', 't2'].map(uuid) as [string, string, string, string, string, string];
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn' };
const WS1 = { id: uuid('ws-1'), code: 'RN7', name: 'RN7 nord', client: 'Ministère', progress: 40, plannedProgress: 50, delayDays: 3 };
// The API asks worksite:read on the worksite as well, for every route under it (PermissionsGuard).
const FOREMAN = [Permission.WORKSITE_READ, Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD, Permission.TIMESHEET_MANAGE];

/** Monday 7 December 2026, 9 h in Tunis: yesterday was a Sunday. */
const MONDAY = '2026-12-07';
const SATURDAY = '2026-12-05';
const REAL_TIMERS = ['setTimeout', 'setInterval', 'setImmediate', 'clearTimeout', 'clearInterval', 'clearImmediate', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'performance', 'hrtime'] as const;

const entry = (workerId: string, workerName: string, over: Partial<IAttendanceEntry> = {}): IAttendanceEntry => ({
  workerId,
  workerName,
  qualification: 'Manœuvre',
  present: null,
  hours: null,
  taskId: null,
  tasks: [
    { id: T1, label: 'Terrassement' },
    { id: T2, label: 'Bordures' },
  ],
  corrections: [],
  ...over,
});
const dayOf = (date: string, entries: IAttendanceEntry[]): IAttendanceDay => ({ worksiteId: WS1.id, date, validatedAt: null, validatedBy: null, entries });
const dayUrl = (date: string) => `${BASE}/worksites/${WS1.id}/attendance/${date}`;

/** Saturday: Hedi on the earthworks, Sami absent, Nabil present — since taken off the worksite. */
const SATURDAY_DAY = dayOf(SATURDAY, [
  entry(W1, 'Hedi Jaziri', { present: true, taskId: T1 }),
  entry(W2, 'Sami Gharbi', { present: false }),
  entry(W3, 'Nabil Ayari', { present: true, taskId: T2 }),
  entry(W4, 'Karim Trabelsi', { present: true, taskId: T2 }),
]);
/** Sunday: nobody — skipped. */
const SUNDAY_DAY = dayOf('2026-12-06', [entry(W1, 'Hedi Jaziri'), entry(W2, 'Sami Gharbi'), entry(W4, 'Karim Trabelsi')]);

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  jest.useFakeTimers({ now: new Date('2026-12-07T08:00:00Z'), doNotFake: [...REAL_TIMERS] });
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
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions: FOREMAN, allWorksites: false, worksiteIds: [WS1.id] }] });
  api.onGet(`${BASE}/my-worksites`).reply(200, [WS1]);
  api.onGet(dayUrl('2026-12-06')).reply(200, SUNDAY_DAY);
  api.onGet(dayUrl(SATURDAY)).reply(200, SATURDAY_DAY);
  api.onPut(new RegExp(`/attendance/${MONDAY}/workers/`)).reply(200, dayOf(MONDAY, []));
  reopen(ME.id);
});
afterEach(() => {
  api.restore();
  renewals.restore();
  jest.useRealTimers();
});

async function open(locale = 'fr') {
  await render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <AttendanceQueueProvider>
          <I18nProvider accountLocale={locale} known>
            <RollCallScreen />
          </I18nProvider>
        </AttendanceQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const puts = () =>
  api.history.put.map((call) => ({ worker: call.url?.split('/workers/')[1], body: JSON.parse(call.data as string) as Record<string, unknown> }));

describe('« comme hier », the source day', () => {
  it('looks back seven days, nearest first', () => {
    expect(daysBefore(MONDAY)).toEqual(['2026-12-06', '2026-12-05', '2026-12-04', '2026-12-03', '2026-12-02', '2026-12-01', '2026-11-30']);
  });

  it('fills in only the present of that day, still expected, not yet tapped — the task kept when it is still theirs', () => {
    const today = keptDay(
      dayOf(MONDAY, [
        entry(W1, 'Hedi Jaziri', { tasks: [{ id: T2, label: 'Bordures' }] }),
        entry(W2, 'Sami Gharbi'),
        entry(W4, 'Karim Trabelsi', { present: false }),
      ]),
    );
    expect(likeYesterday(keptDay(SATURDAY_DAY), today, new Set())).toEqual([{ workerId: W1 }]);
    expect(likeYesterday(keptDay(SATURDAY_DAY), today, new Set([W1]))).toEqual([]);
    // Today unknown: whoever is not queued — without a task, which may no longer be theirs.
    expect(likeYesterday(keptDay(SATURDAY_DAY), null, new Set([W4]))).toEqual([{ workerId: W1 }, { workerId: W3 }]);
  });
});

describe('« comme hier » on the roll call', () => {
  it('skips the Sunday, asks with how many and which day, then fills in the empty rows only', async () => {
    // Today: Nabil is no longer expected; Karim already tapped absent this morning.
    api.onGet(dayUrl(MONDAY)).reply(
      200,
      dayOf(MONDAY, [entry(W1, 'Hedi Jaziri'), entry(W2, 'Sami Gharbi'), entry(W4, 'Karim Trabelsi', { present: false })]),
    );
    await open();
    await fireEvent.press(await screen.findByText('Comme le samedi 5'));
    expect(screen.getByText('Pointer 1 présent comme le samedi 5 ?')).toBeTruthy();
    await fireEvent.press(screen.getByText('Pointer'));

    await waitFor(() => expect(puts()).toEqual([{ worker: W1, body: { present: true, taskId: T1 } }]));
    // Nothing left to fill: the button is gone.
    await waitFor(() => expect(screen.queryByText('Comme le samedi 5')).toBeNull());
  });

  it('taps without a task a worker whose task of the day before is no longer theirs: the API takes it, the row is not refused', async () => {
    api.onGet(dayUrl(MONDAY)).reply(200, dayOf(MONDAY, [entry(W1, 'Hedi Jaziri', { tasks: [{ id: T2, label: 'Bordures' }] }), entry(W4, 'Karim Trabelsi')]));
    await open();
    await fireEvent.press(await screen.findByText('Comme le samedi 5'));
    await fireEvent.press(screen.getByText('Pointer'));

    await waitFor(() =>
      expect(puts()).toEqual([
        { worker: W1, body: { present: true } },
        { worker: W4, body: { present: true, taskId: T2 } },
      ]),
    );
  });

  it('offers nothing on a day already validated', async () => {
    api.onGet(dayUrl(MONDAY)).reply(200, { ...dayOf(MONDAY, [entry(W1, 'Hedi Jaziri'), entry(W4, 'Karim Trabelsi')]), validatedAt: '2026-12-07T17:00:00Z', validatedBy: 'u1' });
    await open();
    expect(await screen.findByText(/Pointage validé/)).toBeTruthy();
    expect(screen.queryByText('Comme le samedi 5')).toBeNull();
    // Nor reads the days before: nothing to fill on a locked day.
    expect(api.history.get.some((call) => call.url?.endsWith(`/attendance/${SATURDAY}`))).toBe(false);
  });

  it('never overwrites a tap waiting in the queue', async () => {
    goOffline();
    api.onGet(dayUrl(MONDAY)).networkError();
    await keepWorksites(ME.id, [WS1] as unknown as IMyWorksite[]);
    await keepDay(ME.id, dayOf(MONDAY, [entry(W1, 'Hedi Jaziri'), entry(W4, 'Karim Trabelsi')]));
    await keepDay(ME.id, SATURDAY_DAY);
    await open();
    // Karim tapped by hand first: present → absent.
    await fireEvent.press(await screen.findByLabelText('Karim Trabelsi, pas encore pointé'));
    await fireEvent.press(await screen.findByLabelText('Karim Trabelsi, présent, en attente d’envoi'));
    await fireEvent.press(await screen.findByText('Comme le samedi 5'));
    expect(screen.getByText('Pointer 1 présent comme le samedi 5 ?')).toBeTruthy();
    await fireEvent.press(screen.getByText('Pointer'));

    await waitFor(async () => expect((await readQueue(ME.id)).queue.map((tap) => [tap.workerId, tap.present])).toEqual([[W4, false], [W1, true]]));
  });

  it('without network, the day never read: from the phone, those not queued only — and it says so', async () => {
    goOffline();
    api.onGet(dayUrl(MONDAY)).networkError();
    await keepWorksites(ME.id, [WS1] as unknown as IMyWorksite[]);
    await keepDay(ME.id, SATURDAY_DAY);
    await open();
    await fireEvent.press(await screen.findByText('Comme le samedi 5'));
    expect(screen.getByText('Pointer 3 présents comme le samedi 5 ?')).toBeTruthy();
    expect(screen.getByText(/La liste du jour n’a pas pu être lue/)).toBeTruthy();
    // The day itself could not be read: the roll call shows its error, the gesture stays.
    expect(screen.getByText('Réessayer')).toBeTruthy();
    await fireEvent.press(screen.getByText('Pointer'));

    await waitFor(async () => expect((await readQueue(ME.id)).queue.map((tap) => tap.workerId)).toEqual([W1, W3, W4]));
    expect(api.history.put).toHaveLength(0);
  });

  it('queues nothing twice on a double press', async () => {
    goOffline();
    api.onGet(dayUrl(MONDAY)).networkError();
    await keepWorksites(ME.id, [WS1] as unknown as IMyWorksite[]);
    await keepDay(ME.id, dayOf(MONDAY, [entry(W1, 'Hedi Jaziri'), entry(W4, 'Karim Trabelsi')]));
    await keepDay(ME.id, SATURDAY_DAY);
    await open();
    await fireEvent.press(await screen.findByText('Comme le samedi 5'));
    const yes = screen.getByText('Pointer');
    await act(async () => {
      void fireEvent.press(yes);
      void fireEvent.press(yes);
    });

    await waitFor(async () => expect((await readQueue(ME.id)).queue.map((tap) => tap.workerId)).toEqual([W1, W4]));
    await act(async () => goOnline());
    await waitFor(() => expect(puts().map((put) => put.worker)).toEqual([W1, W4]));
  });

  it('speaks Arabic, the day named in it', async () => {
    api.onGet(dayUrl(MONDAY)).reply(200, dayOf(MONDAY, [entry(W1, 'Hedi Jaziri'), entry(W4, 'Karim Trabelsi')]));
    await open('ar');
    await fireEvent.press(await screen.findByText(/^كيف نهار السبت/));
    expect(screen.getByText(/^نسجّلو حضور زوز عمّال كيف نهار السبت/)).toBeTruthy();
  });
});

describe('the queue, filled in', () => {
  it('leaves alone a worker tapped in the same moment: only the empty ones are filled', async () => {
    goOffline();
    function Both() {
      const queue = useAttendanceQueue();
      return (
        <Text
          onPress={() => {
            // A tap by hand, then « comme hier » computed before it was seen.
            queue.tap({ worksiteId: WS1.id, date: MONDAY, workerId: W1, present: false });
            queue.fillIn([
              { worksiteId: WS1.id, date: MONDAY, workerId: W1, present: true },
              { worksiteId: WS1.id, date: MONDAY, workerId: W4, present: true },
            ]);
          }}
        >
          go
        </Text>
      );
    }
    await render(
      <QueryClientProvider client={new QueryClient()}>
        <SessionProvider>
          <AttendanceQueueProvider>
            <Both />
          </AttendanceQueueProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(renewals.history.post.length).toBeGreaterThan(0));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    await fireEvent.press(screen.getByText('go'));

    await waitFor(async () => expect((await readQueue(ME.id)).queue.map((tap) => [tap.workerId, tap.present])).toEqual([[W1, false], [W4, true]]));
  });
});
