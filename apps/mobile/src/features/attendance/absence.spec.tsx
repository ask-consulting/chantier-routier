import AsyncStorage from '@react-native-async-storage/async-storage';
import { AbsenceKind, AbsencePart, Permission, type IAttendanceDay, type IAttendanceEntry, type IDayAbsence } from '@chantia/shared';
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
import { siteDay } from './model/attendance';
import { isQueuedTap } from './offline/queue';
import { AttendanceQueueProvider } from './offline/queue-provider';
import { readQueue } from './offline/storage';
import { RollCallScreen } from './ui/roll-call-screen';

/**
 * Why a worker is absent, under « Absent » (docs/21): a reason, then a whole
 * day or half of one. Left out, the API keeps what it has; `null` takes it off.
 */
let mockReady = true;
jest.mock('./absence-ready', () => ({
  get ABSENCE_KIND_READY() {
    return mockReady;
  },
}));
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const W1 = '00000000-0000-4000-8000-000000007731';
const W2 = '00000000-0000-4000-8000-000000007732';
const WS = '00000000-0000-4000-8000-00000000a001';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn' };
const today = siteDay();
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
const dayOf = (entries: IAttendanceEntry[]): IAttendanceDay => ({ worksiteId: WS, date: today, validatedAt: null, validatedBy: null, entries });

let api: MockAdapter;
let renewals: MockAdapter;
let roster: IAttendanceEntry[];
/** Each body the API received, as sent. */
let bodies: Record<string, unknown>[];
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  setPendingWrites('attendance', 0);
  resumeWrites();
  mockReady = true;
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions: [Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD], allWorksites: false, worksiteIds: [WS] }] });
  api.onGet(`${BASE}/my-worksites`).reply(200, [{ id: WS, code: 'RN7', name: 'RN7 nord', client: 'M', progress: 0, plannedProgress: 0, delayDays: 0 }]);
  roster = [entry(W1, 'Hedi Jaziri', { present: false }), entry(W2, 'Sami Gharbi', { present: true, hours: 8 })];
  api.onGet(`${BASE}/worksites/${WS}/attendance/${today}`).reply(() => [200, dayOf(roster)]);
  bodies = [];
  api.onPut(/\/workers\//).reply((config) => {
    const body = JSON.parse(config.data as string) as { present: boolean; absence?: IDayAbsence | null };
    bodies.push(body);
    const worker = config.url?.split('/').pop();
    roster = roster.map((one) =>
      one.workerId === worker ? { ...one, present: body.present, ...(body.absence === undefined ? {} : { absence: body.absence }) } : one,
    );
    return [200, dayOf(roster)];
  });
  reopen(ME.id);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

async function launch() {
  const view = await render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <AttendanceQueueProvider>
          <I18nProvider accountLocale="fr" known>
            <RollCallScreen />
          </I18nProvider>
        </AttendanceQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  await screen.findByText('1 / 2');
  return view;
}
const sent = async (count: number) => {
  await waitFor(() => expect(bodies).toHaveLength(count));
  await waitFor(() => expect(pendingWrites()).toBe(0));
  return bodies[count - 1];
};

describe('why a worker is absent', () => {
  it('a reason, then half a day; the same reason again takes it off — each sent as it is chosen', async () => {
    const view = await launch();
    // Under « Absent » only: the present worker has none.
    expect(screen.getAllByText('Congé payé')).toHaveLength(1);
    expect(screen.queryByText('Demi-journée')).toBeNull();

    await fireEvent.press(screen.getByText('Congé payé'));
    expect(await sent(1)).toEqual({ present: false, absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL } });
    await fireEvent.press(await screen.findByText('Demi-journée'));
    expect(await sent(2)).toEqual({ present: false, absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.HALF } });
    expect(await screen.findByText(/Congé payé, Demi-journée/)).toBeTruthy();
    // Another reason keeps the part.
    await fireEvent.press(screen.getByText('Absence non justifiée'));
    expect(await sent(3)).toEqual({ present: false, absence: { kind: AbsenceKind.UNJUSTIFIED, part: AbsencePart.HALF } });
    await fireEvent.press(screen.getByText('Absence non justifiée'));
    expect(await sent(4)).toEqual({ present: false, absence: null });
    await view.unmount();
  });

  it('marked present again: no absence sent — the API takes a whole day off, keeps a half', async () => {
    roster = [entry(W1, 'Hedi Jaziri', { present: false, absence: { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.FULL } }), roster[1]!];
    const view = await launch();
    // Said on the row, and chosen among the reasons.
    expect(screen.getByText(/Manœuvre · Congé sans solde/)).toBeTruthy();
    expect(screen.getByText('Congé sans solde').parent?.props.accessibilityState).toEqual({ selected: true });
    await fireEvent.press(screen.getByLabelText(/^Hedi Jaziri, /));
    expect(await sent(1)).toEqual({ present: true });
    await view.unmount();
  });

  it('made offline: kept in the queue as a kind, never an amount, and sent once back online', async () => {
    const view = await launch();
    await act(async () => goOffline());
    await fireEvent.press(screen.getByText('Congé sans solde'));
    await waitFor(async () => expect((await readQueue(ME.id)).queue).toHaveLength(1));
    const [kept] = (await readQueue(ME.id)).queue;
    expect(kept).toMatchObject({ workerId: W1, present: false, absence: { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.FULL } });
    expect(JSON.stringify(kept)).not.toMatch(/amount|salary|wage/i);
    // Shown as chosen while it waits: the row says it, the part can be picked.
    expect(screen.getByText(/Manœuvre · Congé sans solde · en attente d’envoi/)).toBeTruthy();
    expect(screen.getByText('Journée')).toBeTruthy();
    await act(async () => goOnline());
    expect(await sent(1)).toEqual({ present: false, absence: { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.FULL } });
    await view.unmount();
  });

  it('closed: nothing shown, and a tap is sent exactly as before', async () => {
    mockReady = false;
    roster = [entry(W1, 'Hedi Jaziri', { present: false, absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL } }), roster[1]!];
    const view = await launch();
    expect(screen.queryByText(/Congé payé/)).toBeNull();
    await fireEvent.press(screen.getByLabelText(/^Hedi Jaziri, /));
    expect(await sent(1)).toEqual({ present: true });
    await view.unmount();
  });
});

describe('a queued tap read from the phone', () => {
  const tap = { worksiteId: WS, date: today, workerId: W1, present: false, queuedAt: 1, attempts: 0, nextTryAt: 1 };
  it('made before absences, or with one: taken', () => {
    expect(isQueuedTap(tap)).toBe(true);
    expect(isQueuedTap({ ...tap, absence: null })).toBe(true);
    expect(isQueuedTap({ ...tap, absence: { kind: 'paid_leave', part: 'half' } })).toBe(true);
  });
  it('an absence the app does not write: left out, never sent', () => {
    expect(isQueuedTap({ ...tap, absence: { kind: 'holiday', part: 'full' } })).toBe(false);
    expect(isQueuedTap({ ...tap, absence: { kind: 'paid_leave', part: 'quarter' } })).toBe(false);
    expect(isQueuedTap({ ...tap, absence: { kind: 'paid_leave', part: 'full', amount: 30 } })).toBe(false);
    expect(isQueuedTap({ ...tap, absence: 'paid_leave' })).toBe(false);
    // Under « Absent » only.
    expect(isQueuedTap({ ...tap, present: true, absence: { kind: 'paid_leave', part: 'full' } })).toBe(false);
  });
});
