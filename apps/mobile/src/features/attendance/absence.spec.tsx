import AsyncStorage from '@react-native-async-storage/async-storage';
import { AbsenceKind, AbsencePart, Locale, Permission, type IAttendanceDay, type IAttendanceEntry, type IDayAbsence } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { Alert } from 'react-native';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { reopen } from '@/shared/offline/device-store';
import { pendingWrites, resumeWrites, setPendingWrites } from '@/shared/offline/outbox';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { translate } from '@/shared/i18n/i18n';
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

async function launch(count = '1 / 2') {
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
  await screen.findByText(count);
  return view;
}
/** « Present » over a whole day of leave: asked first, here always answered yes (`leave.spec`). */
const takeOff = async (label: RegExp) => {
  const asked = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await fireEvent.press(screen.getByLabelText(label));
  expect(asked).toHaveBeenCalledTimes(1);
  await act(async () => asked.mock.lastCall![2]!.find((button) => button.style === 'destructive')!.onPress!());
  asked.mockRestore();
};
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

  it('marked present again: no absence sent — the API takes a whole day off, with the version read; keeps a half, without', async () => {
    roster = [entry(W1, 'Hedi Jaziri', { present: false, absence: { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.FULL }, updatedAt: '2026-12-11T08:00:00.000Z' }), roster[1]!];
    const view = await launch();
    // Said on the row, and chosen among the reasons.
    expect(screen.getByText(/Manœuvre · Congé sans solde/)).toBeTruthy();
    expect(screen.getByText('Congé sans solde').parent?.props.accessibilityState).toEqual({ selected: true });
    await takeOff(/^Hedi Jaziri, /);
    expect(await sent(1)).toEqual({ present: true, expectedUpdatedAt: '2026-12-11T08:00:00.000Z' });
    await view.unmount();

    // Half a day of leave: « present » keeps it — no version.
    bodies = [];
    roster = [entry(W1, 'Hedi Jaziri', { present: false, absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.HALF }, updatedAt: '2026-12-11T08:00:00.000Z' }), roster[1]!];
    const half = await launch();
    await fireEvent.press(screen.getByLabelText(/^Hedi Jaziri, /));
    expect(await sent(1)).toEqual({ present: true });
    await half.unmount();

    // Not a leave: « unjustified » taken off by « present », no version either.
    bodies = [];
    roster = [entry(W1, 'Hedi Jaziri', { present: false, absence: { kind: AbsenceKind.UNJUSTIFIED, part: AbsencePart.FULL }, updatedAt: '2026-12-11T08:00:00.000Z' }), roster[1]!];
    const unjustified = await launch();
    await fireEvent.press(screen.getByLabelText(/^Hedi Jaziri, /));
    expect(await sent(1)).toEqual({ present: true });
    await unjustified.unmount();
  });

  it('« Tous présents » leaves whoever is on leave as they are: the others only', async () => {
    roster = [entry(W1, 'Hedi Jaziri', { present: false, absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL }, updatedAt: '2026-12-11T08:00:00.000Z' }), entry(W2, 'Sami Gharbi', { present: false, updatedAt: '2026-12-11T09:00:00.000Z' })];
    const view = await launch('0 / 2');
    await fireEvent.press(screen.getByText('Tous présents'));
    expect(await sent(1)).toEqual({ present: true });
    expect(roster.map((one) => one.present)).toEqual([false, true]);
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

  it('a leave the office set, changed in any way: with the day’s version as read — never otherwise', async () => {
    const leave = { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL };
    roster = [entry(W1, 'Hedi Jaziri', { present: false, absence: leave, updatedAt: '2026-12-11T08:00:00.000Z' }), roster[1]!];
    const view = await launch();
    // Half of it: the version.
    await fireEvent.press(screen.getByText('Demi-journée'));
    expect(await sent(1)).toEqual({ present: false, absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.HALF }, expectedUpdatedAt: '2026-12-11T08:00:00.000Z' });
    await view.unmount();

    // Another leave: the version.
    bodies = [];
    roster = [entry(W1, 'Hedi Jaziri', { present: false, absence: leave, updatedAt: '2026-12-11T08:00:00.000Z' }), roster[1]!];
    const other = await launch();
    await fireEvent.press(screen.getByText('Congé sans solde'));
    expect(await sent(1)).toEqual({ present: false, absence: { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.FULL }, expectedUpdatedAt: '2026-12-11T08:00:00.000Z' });
    await other.unmount();

    // No leave held: a reason set, no version.
    bodies = [];
    roster = [entry(W1, 'Hedi Jaziri', { present: false, updatedAt: '2026-12-11T08:00:00.000Z' }), roster[1]!];
    const none = await launch();
    await fireEvent.press(screen.getByText('Congé payé'));
    expect(await sent(1)).toEqual({ present: false, absence: leave });
    await none.unmount();

    bodies = [];
    roster = [entry(W1, 'Hedi Jaziri', { present: false, absence: leave, updatedAt: '2026-12-11T08:00:00.000Z' }), roster[1]!];
    const again = await launch();
    await fireEvent.press(screen.getByText('Absence non justifiée'));
    expect(await sent(1)).toEqual({ present: false, absence: { kind: AbsenceKind.UNJUSTIFIED, part: AbsencePart.FULL }, expectedUpdatedAt: '2026-12-11T08:00:00.000Z' });
    await again.unmount();
  });

  it('the office changed the day since: refused, said on the row, never sent again — the leave stays', async () => {
    const leave = { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.FULL };
    roster = [entry(W1, 'Hedi Jaziri', { present: false, absence: leave, updatedAt: '2026-12-11T08:00:00.000Z' }), roster[1]!];
    api.onPut(/\/workers\//).reply((config) => {
      bodies.push(JSON.parse(config.data as string) as Record<string, unknown>);
      return [409, { statusCode: 409, message: 'Stale', errors: [{ field: 'expectedUpdatedAt', code: 'form.errors.stale', message: 'Stale' }] }];
    });
    const view = await launch();
    await fireEvent.press(screen.getByText('Congé sans solde'));
    expect(await screen.findByText(/Le bureau a changé ce jour entre-temps/)).toBeTruthy();
    // Shown as the API keeps it, the leave chosen.
    expect(screen.getByText('Congé sans solde').parent?.props.accessibilityState).toEqual({ selected: true });
    expect((await readQueue(ME.id)).queue.map((one) => one.refused)).toEqual(['attendance.errors.changedAtOffice']);
    // Everything that sends again — past the longest wait, the network back, the app back — sends nothing.
    const later = Date.now() + 10 * 60_000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(later);
    await act(async () => goOffline());
    await act(async () => goOnline());
    resumeWrites();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await waitFor(() => expect(pendingWrites()).toBe(0));
    expect(bodies).toHaveLength(1);
    clock.mockRestore();
    await view.unmount();
  });

  it('a leave set at the office, met by « present »: refused for good, the row says to see the office — in fr and ar', async () => {
    roster = [entry(W1, 'Hedi Jaziri', { present: false, absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL }, updatedAt: '2026-12-11T08:00:00.000Z' }), roster[1]!];
    api.onPut(/\/workers\//).reply((config) => {
      bodies.push(JSON.parse(config.data as string) as Record<string, unknown>);
      return [409, { statusCode: 409, message: 'Stale', errors: [{ field: 'absence', code: 'form.errors.stale', message: 'Stale' }] }];
    });
    const view = await launch();
    await takeOff(/^Hedi Jaziri, /);
    expect(await screen.findByText(/Le bureau a posé un congé ce jour-là : voyez avec lui/)).toBeTruthy();
    expect((await readQueue(ME.id)).queue.map((one) => one.refused)).toEqual(['attendance.errors.leaveAtOffice']);
    // Never sent again.
    await act(async () => goOffline());
    await act(async () => goOnline());
    await new Promise((resolve) => setTimeout(resolve, 0));
    await waitFor(() => expect(pendingWrites()).toBe(0));
    expect(bodies).toHaveLength(1);
    await view.unmount();
    expect(translate(Locale.ARABIC, 'attendance.errors.leaveAtOffice')).toMatch(/^البيرو حطّ كونجي/);
  });

  it('closed: no reason shown, and a tap sent as before — with the version the API asks over a whole day of leave', async () => {
    mockReady = false;
    roster = [entry(W1, 'Hedi Jaziri', { present: false, absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL }, updatedAt: '2026-12-11T08:00:00.000Z' }), roster[1]!];
    const view = await launch();
    expect(screen.queryByText(/Congé payé/)).toBeNull();
    await takeOff(/^Hedi Jaziri, /);
    expect(await sent(1)).toEqual({ present: true, expectedUpdatedAt: '2026-12-11T08:00:00.000Z' });
    await view.unmount();
  });
});

describe('a queued tap read from the phone', () => {
  const tap = { worksiteId: WS, date: today, workerId: W1, present: false, queuedAt: 1, attempts: 0, nextTryAt: 1 };
  it('made before absences, or with one: taken', () => {
    expect(isQueuedTap(tap)).toBe(true);
    expect(isQueuedTap({ ...tap, absence: null })).toBe(true);
    expect(isQueuedTap({ ...tap, absence: { kind: 'paid_leave', part: 'half' } })).toBe(true);
    expect(isQueuedTap({ ...tap, absence: null, expectedUpdatedAt: '2026-12-11T08:00:00.000Z' })).toBe(true);
    // « Present » over a whole day of leave carries the version too.
    expect(isQueuedTap({ ...tap, present: true, expectedUpdatedAt: '2026-12-11T08:00:00.000Z' })).toBe(true);
  });
  it('an absence the app does not write: left out, never sent', () => {
    expect(isQueuedTap({ ...tap, absence: { kind: 'holiday', part: 'full' } })).toBe(false);
    expect(isQueuedTap({ ...tap, absence: { kind: 'paid_leave', part: 'quarter' } })).toBe(false);
    expect(isQueuedTap({ ...tap, absence: { kind: 'paid_leave', part: 'full', amount: 30 } })).toBe(false);
    expect(isQueuedTap({ ...tap, absence: 'paid_leave' })).toBe(false);
    // A version is a date as the API writes it, never blank nor a long text.
    expect(isQueuedTap({ ...tap, expectedUpdatedAt: '' })).toBe(false);
    expect(isQueuedTap({ ...tap, expectedUpdatedAt: 'x'.repeat(41) })).toBe(false);
    expect(isQueuedTap({ ...tap, expectedUpdatedAt: 42 })).toBe(false);
    // Under « Absent » only.
    expect(isQueuedTap({ ...tap, present: true, absence: { kind: 'paid_leave', part: 'full' } })).toBe(false);
  });
});
