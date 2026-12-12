import AsyncStorage from '@react-native-async-storage/async-storage';
import { absenceAfter, AbsenceKind, AbsencePart, leaveChangeNeedsVersion, Permission, type IAttendanceDay, type IDayAbsence, type IRecordAttendance } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { reopen } from '@/shared/offline/device-store';
import { pendingWrites, resumeWrites, setPendingWrites } from '@/shared/offline/outbox';
import { resetMocks } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { siteDay } from './model/attendance';
import { after, type QueuedTap } from './offline/queue';
import { AttendanceQueueProvider } from './offline/queue-provider';
import { RollCallScreen } from './ui/roll-call-screen';

/** A second tap keeps the version of the first one while that one waits (docs/21). The API here asks and checks it as the real one does. */
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const W1 = '00000000-0000-4000-8000-000000007741';
const W2 = '00000000-0000-4000-8000-000000007742';
const WS = '00000000-0000-4000-8000-00000000a001';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn' };
const DAY = `${BASE}/worksites/${WS}/attendance/${siteDay()}`;
const of = (kind: AbsenceKind, part = AbsencePart.FULL): IDayAbsence => ({ kind, part });
const PAID = of(AbsenceKind.PAID_LEAVE);
const UNPAID = of(AbsenceKind.UNPAID_LEAVE);
const REFUSED = /^Le bureau a /;

type Row = { name: string; present: boolean | null; absence: IDayAbsence | null; updatedAt: string | null };
let rows: Record<string, Row>;
let clock: number;
let bodies: (IRecordAttendance & { worker: string })[];
/** The requests on Hedi's row the server fails before reading them, by number. */
let failing: number[];
let hold: Promise<void> | null;
/** What the office does between a write and its answer. */
let meanwhile: (() => void) | null;
let client: QueryClient;
let api: MockAdapter;
let renewals: MockAdapter;

const set = (worker: string, present: boolean, absence: IDayAbsence | null) => {
  clock += 1;
  rows[worker] = { name: rows[worker]!.name, present, absence, updatedAt: `2026-12-11T08:00:${String(clock).padStart(2, '0')}.000Z` };
};
const day = (): IAttendanceDay => ({
  worksiteId: WS,
  date: siteDay(),
  validatedAt: null,
  validatedBy: null,
  entries: Object.entries(rows).map(([workerId, { name, ...row }]) => ({ workerId, workerName: name, qualification: null, hours: null, taskId: null, tasks: [], corrections: [], ...row })),
});
const stale = (field: string): [number, object] => [409, { statusCode: 409, message: 'Stale', errors: [{ field, code: 'form.errors.stale', message: 'Stale' }] }];
const onHedi = () => bodies.filter((one) => one.worker === W1);

beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  setPendingWrites('attendance', 0);
  resumeWrites();
  rows = { [W1]: { name: 'Hedi', present: null, absence: null, updatedAt: null }, [W2]: { name: 'Sami', present: null, absence: null, updatedAt: null } };
  clock = 0;
  bodies = [];
  failing = [];
  hold = null;
  meanwhile = null;
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions: [Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD], allWorksites: false, worksiteIds: [WS] }] });
  api.onGet(`${BASE}/my-worksites`).reply(200, [{ id: WS, code: 'RN7', name: 'RN7 nord', client: 'M', progress: 0, plannedProgress: 0, delayDays: 0 }]);
  api.onGet(DAY).reply(() => [200, day()]);
  api.onPut(/\/workers\//).reply(async (config) => {
    const worker = config.url!.split('/').pop()!;
    const body = JSON.parse(config.data as string) as IRecordAttendance;
    bodies.push({ worker, ...body });
    if (worker === W1 && failing.includes(onHedi().length)) {
      return [503, {}];
    }
    const { absence: kept, updatedAt } = rows[worker]!;
    if (leaveChangeNeedsVersion(kept, body) && body.expectedUpdatedAt !== updatedAt) {
      return stale('absence');
    }
    if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== updatedAt) {
      return stale('expectedUpdatedAt');
    }
    set(worker, body.present, absenceAfter(kept, body).absence);
    const recordedUpdatedAt = rows[worker]!.updatedAt!;
    await hold;
    meanwhile?.();
    return [200, { ...day(), recordedUpdatedAt }];
  });
  reopen(ME.id);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

async function launch() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = await render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <AttendanceQueueProvider>
          <I18nProvider accountLocale="fr" known>
            <RollCallScreen />
          </I18nProvider>
        </AttendanceQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  await screen.findByLabelText(/^Hedi, /);
  return view;
}
const hedi = () => fireEvent.press(screen.getByLabelText(/^Hedi, /));
const chip = (label: string) => fireEvent.press(screen.getByText(label));
const asked = () => screen.queryByText(/^Un congé est posé ce jour-là/) !== null;
const settled = () => waitFor(() => expect(pendingWrites()).toBe(0));

describe('a second tap while the first one waits', () => {
  it.each([
    ['a leave waiting, then half of it', 'Congé payé', () => chip('Demi-journée')],
    ['a leave waiting, then « present »', 'Congé payé', hedi],
    ['no leave waiting, then one', 'Absence non justifiée', () => chip('Congé payé')],
    ['no leave waiting, then « present »', 'Absence non justifiée', hedi],
  ])('%s: the office having set another leave since, refused, and the office’s leave is shown', async (_, first, second) => {
    set(W1, false, null);
    failing = [1];
    const view = await launch();
    await chip(first);
    await waitFor(() => expect(onHedi()).toHaveLength(1));
    set(W1, false, UNPAID);
    // The day comes back with another worker's tap: the row still shows the tap waiting.
    await fireEvent.press(screen.getByLabelText(/^Sami, /));
    await screen.findByLabelText('Sami, présent');
    expect(screen.getByLabelText(new RegExp(`^Hedi, absent, ${first}, en attente`))).toBeTruthy();
    await second();
    expect(await screen.findByText(REFUSED)).toBeTruthy();
    expect(onHedi()).toHaveLength(2);
    expect(onHedi()[1]).not.toHaveProperty('expectedUpdatedAt');
    expect(rows[W1]).toMatchObject({ present: false, absence: UNPAID });
    expect(screen.getByLabelText('Hedi, absent, Congé sans solde')).toBeTruthy();
    // Seen now: changed only once asked, from the version it has.
    const { updatedAt } = rows[W1]!;
    await chip('Congé payé');
    expect(asked()).toBe(true);
    await chip('Changer le congé');
    await settled();
    expect(onHedi()[2]).toMatchObject({ absence: PAID, expectedUpdatedAt: updatedAt });
    expect(rows[W1]).toMatchObject({ absence: PAID });
    await view.unmount();
  });

  it.each([
    ['« present »', hedi],
    ['another leave', () => chip('Absence non justifiée')],
  ])('a leave changed, waiting, then %s: with the version first read, refused once the office has changed it', async (_, second) => {
    set(W1, false, PAID);
    const read = rows[W1]!.updatedAt;
    failing = [1];
    const view = await launch();
    await chip('Demi-journée');
    await chip('Changer le congé');
    await waitFor(() => expect(onHedi()).toHaveLength(1));
    set(W1, false, UNPAID);
    await act(async () => client.invalidateQueries());
    await second();
    expect(await screen.findByText(REFUSED)).toBeTruthy();
    expect(onHedi()[1]).toMatchObject({ expectedUpdatedAt: read });
    expect(rows[W1]).toMatchObject({ present: false, absence: UNPAID });
    expect(screen.getByLabelText('Hedi, absent, Congé sans solde')).toBeTruthy();
    await view.unmount();
  });

  it('nothing recorded when the first tap was made: a leave set since is not changed by the next ones', async () => {
    failing = [1, 2];
    const view = await launch();
    await hedi();
    await waitFor(() => expect(onHedi()).toHaveLength(1));
    set(W1, false, UNPAID);
    await act(async () => client.invalidateQueries());
    await hedi();
    await waitFor(() => expect(onHedi()).toHaveLength(2));
    await chip('Congé payé');
    // The leave shows under « absent »: asked, and still not from the version read since.
    await chip('Changer le congé');
    expect(await screen.findByText(REFUSED)).toBeTruthy();
    expect(onHedi()[2]).not.toHaveProperty('expectedUpdatedAt');
    expect(rows[W1]).toMatchObject({ absence: UNPAID });
    await view.unmount();
  });

  it('« Congé payé » then « Demi-journée », quickly: both taken, the second from what the first wrote', async () => {
    set(W1, false, null);
    let release = () => {};
    hold = new Promise((resolve) => (release = resolve));
    const view = await launch();
    await chip('Congé payé');
    await chip('Demi-journée');
    await act(async () => release());
    await settled();
    expect(onHedi()).toHaveLength(2);
    expect(rows[W1]).toMatchObject({ absence: of(AbsenceKind.PAID_LEAVE, AbsencePart.HALF) });
    expect(await screen.findByLabelText('Hedi, absent, Congé payé, Demi-journée')).toBeTruthy();
    expect(screen.queryByText(REFUSED)).toBeNull();
    await view.unmount();
  });

  it('the same, the office having changed the day before the first answer: refused', async () => {
    set(W1, false, null);
    let release = () => {};
    hold = new Promise((resolve) => (release = resolve));
    meanwhile = () => set(W1, false, UNPAID);
    const view = await launch();
    await chip('Congé payé');
    await chip('Demi-journée');
    await act(async () => release());
    expect(await screen.findByText(REFUSED)).toBeTruthy();
    expect(rows[W1]).toMatchObject({ absence: UNPAID });
    await view.unmount();
  });

  it('half a day of leave, « present », « absent », then another reason while nothing leaves: the version first read, taken', async () => {
    set(W1, false, of(AbsenceKind.PAID_LEAVE, AbsencePart.HALF));
    const read = rows[W1]!.updatedAt;
    failing = [1, 2];
    const view = await launch();
    await hedi();
    await waitFor(() => expect(onHedi()).toHaveLength(1));
    await hedi();
    await waitFor(() => expect(onHedi()).toHaveLength(2));
    await chip('Congé sans solde');
    await chip('Changer le congé');
    await settled();
    expect(onHedi().map((one) => one.expectedUpdatedAt)).toEqual([undefined, undefined, read]);
    expect(rows[W1]).toMatchObject({ absence: of(AbsenceKind.UNPAID_LEAVE, AbsencePart.HALF) });
    await view.unmount();
  });
});

it('a tap refused on a day not read again yet: read again at once, the office’s leave shown', async () => {
  set(W1, false, null);
  const view = await launch();
  set(W1, false, UNPAID);
  await chip('Congé payé');
  expect(await screen.findByText(REFUSED)).toBeTruthy();
  expect(await screen.findByLabelText('Hedi, absent, Congé sans solde')).toBeTruthy();
  await view.unmount();
});

it.each([
  ['another reason', () => chip('Congé sans solde')],
  ['« present »', hedi],
])('the question on %s closes once the day read again has another version', async (_, gesture) => {
  set(W1, false, PAID);
  const view = await launch();
  await gesture();
  expect(asked()).toBe(true);
  // Read again as it was: still the same question.
  await act(async () => client.invalidateQueries());
  expect(asked()).toBe(true);
  set(W1, false, PAID);
  await act(async () => client.invalidateQueries());
  await waitFor(() => expect(asked()).toBe(false));
  expect(bodies).toHaveLength(0);
  await view.unmount();
});

it('the API giving no version back — an absence nobody here has seen: the next tap keeps its own', () => {
  const tap: QueuedTap = { worksiteId: WS, date: siteDay(), workerId: W1, present: false, absence: PAID, read: { absence: null, updatedAt: 'v1' }, queuedAt: 1, attempts: 0, nextTryAt: 1 };
  expect(after(tap, day())).toBe(tap);
});
