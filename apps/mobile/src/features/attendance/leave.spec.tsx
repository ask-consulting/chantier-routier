import AsyncStorage from '@react-native-async-storage/async-storage';
import { AbsenceKind, AbsencePart, leaveChangeNeedsVersion, Permission, type IAttendanceDay, type IAttendanceEntry, type IDayAbsence, type IRecordAttendance } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { SessionProvider, useSession } from '@/features/session/session-provider';
import { signOut } from '@/shared/api/session';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { reopen } from '@/shared/offline/device-store';
import { pendingWrites, resumeWrites, setPendingWrites } from '@/shared/offline/outbox';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { siteDay } from './model/attendance';
import { AttendanceQueueProvider } from './offline/queue-provider';
import { readQueue } from './offline/storage';
import { RollCallScreen } from './ui/roll-call-screen';

/**
 * A leave set at the office is what the day is paid on: the roll call says
 * it, and takes it off only for whoever answered so — the reasons shown or not.
 */
const mockStore = new Map<string, string>();
// Closed, as it was before the reasons were shown; open, `absence.spec`.
jest.mock('./absence-ready', () => ({ ABSENCE_KIND_READY: false }));
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const [W1, W2, W3] = ['7731', '7732', '7733'].map((end) => `00000000-0000-4000-8000-00000000${end}`) as [string, string, string];
const WS = '00000000-0000-4000-8000-00000000a001';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn' };
const AT = '2026-12-11T08:00:00.000Z';
const LEAVE: IDayAbsence = { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL };
const WORDS = {
  fr: { absent: 'absent', leave: 'congé', half: 'congé, demi-journée', ask: 'Un congé est posé ce jour-là : le retirer ?', after: 'Une fois retiré, le bureau devra le reposer.', keep: 'Garder le congé', remove: 'Retirer le congé', all: 'Tous présents', one: '1 personne en congé n’a pas été touchée.', two: '2 personnes en congé n’ont pas été touchées.', atOffice: /^Le bureau a posé un congé ce jour-là/ },
  ar: { absent: 'غايب', leave: 'كونجي', half: 'كونجي، نص نهار', ask: 'فما كونجي في النهار هذا: تنحّيه؟', after: 'كان تنحّيه، البيرو لازم يعاود يحطّو.', keep: 'خلّي الكونجي', remove: 'نحّي الكونجي', all: 'الكل حاضرين', one: 'واحد في كونجي: ما بدّلنا عليه شي.', two: 'زوز في كونجي: ما بدّلنا عليهم شي.', atOffice: /^البيرو حطّ كونجي/ },
};

type Row = Pick<IAttendanceEntry, 'workerId' | 'workerName' | 'present'> & { absence: IDayAbsence | null };
let rows: Row[];
let bodies: (IRecordAttendance & { worker: string })[];
let api: MockAdapter;
let renewals: MockAdapter;
const day = (): IAttendanceDay => ({
  worksiteId: WS,
  date: siteDay(),
  validatedAt: null,
  validatedBy: null,
  entries: rows.map((row) => ({ ...row, qualification: 'Maçon', hours: null, taskId: null, tasks: [], corrections: [], updatedAt: row.present === null ? null : AT })),
});
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  setPendingWrites('attendance', 0);
  resumeWrites();
  rows = [
    { workerId: W1, workerName: 'Hedi', present: false, absence: LEAVE },
    { workerId: W2, workerName: 'Sami', present: null, absence: null },
    { workerId: W3, workerName: 'Nabil', present: false, absence: { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.HALF } },
  ];
  bodies = [];
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions: [Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD], allWorksites: false, worksiteIds: [WS] }] });
  api.onGet(`${BASE}/my-worksites`).reply(200, [{ id: WS, code: 'RN7', name: 'RN7 nord', client: 'M', progress: 0, plannedProgress: 0, delayDays: 0 }]);
  api.onGet(`${BASE}/worksites/${WS}/attendance/${siteDay()}`).reply(() => [200, day()]);
  // As the API: a leave changed only with the version of the day that holds it.
  api.onPut(/\/workers\//).reply((config) => {
    const worker = config.url!.split('/').pop()!;
    const body = JSON.parse(config.data as string) as IRecordAttendance;
    bodies.push({ worker, ...body });
    const row = rows.find((one) => one.workerId === worker)!;
    const needs = leaveChangeNeedsVersion(row.absence, body);
    if (needs && body.expectedUpdatedAt !== AT) {
      return [409, { statusCode: 409, message: 'Stale', errors: [{ field: 'absence', code: 'form.errors.stale', message: 'Stale' }] }];
    }
    rows = rows.map((one) => (one === row ? { ...one, present: body.present, absence: needs ? null : one.absence } : one));
    return [200, day()];
  });
  reopen(ME.id);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const app = (locale: 'fr' | 'ar', beside?: ReactNode) => (
    <QueryClientProvider client={client}>
      <SessionProvider>
        <AttendanceQueueProvider>
          <I18nProvider accountLocale={locale} known>
            <RollCallScreen />
            {beside}
          </I18nProvider>
        </AttendanceQueueProvider>
      </SessionProvider>
    </QueryClientProvider>
);

async function launch(locale: 'fr' | 'ar' = 'fr', beside?: ReactNode) {
  client.clear();
  const view = await render(app(locale, beside));
  await screen.findByLabelText(/^Hedi, /);
  return view;
}
const press = (name: string) => fireEvent.press(screen.getByLabelText(new RegExp(`^${name}, `)));
const settled = () => waitFor(() => expect(pendingWrites()).toBe(0));

describe.each(['fr', 'ar'] as const)('a leave on the roll call (%s)', (locale) => {
  const said = WORDS[locale];

  it('is said on the row, read aloud too', async () => {
    const view = await launch(locale);
    expect(screen.getByLabelText(`Hedi, ${said.absent}, ${said.leave}`)).toBeTruthy();
    expect(screen.getByText(`Maçon · ${said.leave}`)).toBeTruthy();
    expect(screen.getByText(`Maçon · ${said.half}`)).toBeTruthy();
    await view.unmount();
  });

  it('« present » asks first: not answered, or kept, nothing changes; taken off, it goes with the version read', async () => {
    const view = await launch(locale);
    await press('Hedi');
    expect(screen.getByText(said.ask)).toBeTruthy();
    expect(screen.getByText(said.after)).toBeTruthy();
    await settled();
    expect(bodies).toEqual([]);
    await fireEvent.press(screen.getByText(said.keep));
    expect(screen.queryByText(said.ask)).toBeNull();
    expect(bodies).toEqual([]);
    expect(screen.getByLabelText(`Hedi, ${said.absent}, ${said.leave}`)).toBeTruthy();
    await press('Hedi');
    await fireEvent.press(screen.getByText(said.remove));
    expect(screen.queryByText(said.ask)).toBeNull();
    await waitFor(() => expect(bodies).toEqual([{ worker: W1, present: true, expectedUpdatedAt: AT }]));
    await settled();
    await view.unmount();
  });

  it('« everybody present » leaves them as they are, and says how many — half a day of leave stays, its worker present', async () => {
    const view = await launch(locale);
    expect(screen.queryByText(said.one)).toBeNull();
    await fireEvent.press(screen.getByText(said.all));
    await waitFor(() => expect(bodies.map((one) => one.worker).sort()).toEqual([W2, W3]));
    await settled();
    expect(screen.getByText(said.one)).toBeTruthy();
    expect(rows).toMatchObject([{ present: false, absence: LEAVE }, { present: true }, { present: true, absence: { part: AbsencePart.HALF } }]);
    expect(screen.queryByText(said.ask)).toBeNull();
    await view.unmount();
  });

  it('nobody left to mark but people on leave: said at once', async () => {
    rows = [rows[0]!, { ...rows[1]!, present: false, absence: LEAVE }, { ...rows[2]!, present: true }];
    const view = await launch(locale);
    expect(screen.getByText(said.two)).toBeTruthy();
    await fireEvent.press(screen.getByText(said.all));
    await settled();
    expect(bodies).toEqual([]);
    await view.unmount();
  });

  it('the list kept on the phone, from before the leave: the tap is refused, the leave stays, and the row says so', async () => {
    const leaves = rows[0]!;
    rows = [{ ...leaves, present: null, absence: null }, ...rows.slice(1)];
    const first = await launch(locale);
    await first.unmount();
    await act(async () => goOffline());
    const view = await launch(locale);
    await press('Hedi');
    await fireEvent.press(screen.getByText(said.all));
    rows = [leaves, ...rows.slice(1)];
    await act(async () => goOnline());
    expect(await screen.findByText(said.atOffice)).toBeTruthy();
    await settled();
    expect(bodies.find((one) => one.worker === W1)).toEqual({ worker: W1, present: true });
    expect(rows[0]).toMatchObject({ present: false, absence: LEAVE });
    await view.unmount();
  });
});

it('the question open, the session changes: gone with the screen, nothing sent nor kept', async () => {
  const view = await launch();
  await press('Hedi');
  expect(screen.getByText(WORDS.fr.ask)).toBeTruthy();
  await act(() => signOut());
  await waitFor(() => expect(screen.queryByText(WORDS.fr.ask)).toBeNull());
  expect(screen.queryByText(/Hedi/)).toBeNull();
  reopen(ME.id);
  expect((await readQueue(ME.id)).queue).toEqual([]);
  expect(bodies).toEqual([]);
  await view.unmount();
});

it('the question open, another company chosen: gone with the account, nothing sent nor kept under either', async () => {
  const NEXT = { ...ME, id: 'u1-b' };
  renewals.onPost(`${BASE}/auth/switch`).reply(200, { accessToken: 'access-b', refreshToken: 'refresh-b', expiresIn: 300, user: NEXT });
  let change!: () => Promise<unknown>;
  function Session() {
    const { user, switchAccount } = useSession();
    change = () => switchAccount(NEXT.id);
    return <Text>{`account ${user?.id}`}</Text>;
  }
  const view = await launch('fr', <Session />);
  await press('Hedi');
  expect(screen.getByText(WORDS.fr.ask)).toBeTruthy();
  const late = screen.getByText(WORDS.fr.remove);
  // The next account reads the very same day: the rows alike, the question is still the former one's.
  await act(() => change());
  expect(screen.getByText('account u1-b')).toBeTruthy();
  await screen.findByLabelText(/^Hedi, /);
  expect(screen.queryByText(WORDS.fr.ask)).toBeNull();
  await fireEvent.press(late);
  await settled();
  reopen(ME.id);
  expect([...(await readQueue(ME.id)).queue, ...(await readQueue(NEXT.id)).queue]).toEqual([]);
  expect(bodies).toEqual([]);
  await view.unmount();
});

it('the question open, the leave taken off at the office: no longer asked', async () => {
  const view = await launch();
  await press('Hedi');
  rows = [{ ...rows[0]!, present: true, absence: null }, ...rows.slice(1)];
  await act(async () => void (await client.refetchQueries()));
  expect(screen.queryByText(WORDS.fr.ask)).toBeNull();
  await view.unmount();
});

it('taken off, then refused: not asked again by itself — the row says why', async () => {
  const view = await launch();
  await press('Hedi');
  api.resetHandlers();
  api.onGet(`${BASE}/worksites/${WS}/attendance/${siteDay()}`).reply(() => [200, day()]);
  api.onPut(/\/workers\//).reply(409, { statusCode: 409, message: 'Stale', errors: [{ field: 'absence', code: 'form.errors.stale', message: 'Stale' }] });
  await fireEvent.press(screen.getByText(WORDS.fr.remove));
  expect(await screen.findByText(WORDS.fr.atOffice)).toBeTruthy();
  await settled();
  expect(screen.getByLabelText(/^Hedi, absent, congé/)).toBeTruthy();
  expect(screen.queryByText(WORDS.fr.ask)).toBeNull();
  await view.unmount();
});

it('the question open, the day validated elsewhere: no longer asked', async () => {
  const view = await launch();
  await press('Hedi');
  api.onGet(`${BASE}/worksites/${WS}/attendance/${siteDay()}`).reply(() => [200, { ...day(), validatedAt: AT, validatedBy: 'Amel Ben Salah' }]);
  await act(async () => void (await client.refetchQueries()));
  expect(screen.getByLabelText(/^Hedi, absent, congé/)).toBeTruthy();
  expect(screen.queryByText(WORDS.fr.ask)).toBeNull();
  await view.unmount();
});

it('marked absent, or present without a leave: never asked', async () => {
  rows = [{ ...rows[0]!, absence: { kind: AbsenceKind.UNJUSTIFIED, part: AbsencePart.FULL } }, ...rows.slice(1)];
  const view = await launch();
  await press('Hedi');
  await press('Nabil');
  await settled();
  await press('Hedi');
  await settled();
  expect(bodies).toHaveLength(3);
  expect(screen.queryByText(WORDS.fr.ask)).toBeNull();
  // « Everybody present », nobody on leave: nothing to say of any.
  rows = rows.map((row) => ({ ...row, present: true, absence: null }));
  await fireEvent.press(screen.getByText('Tous présents'));
  await settled();
  expect(screen.queryByText(/en congé/)).toBeNull();
  await view.unmount();
});
