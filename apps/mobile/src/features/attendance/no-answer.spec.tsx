import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError, Permission, type IAttendanceDay } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, NetworkError, perhapsDone, sessionClient, SessionChangedError } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { attendanceKeys } from './api';
import { siteDay } from './model/attendance';
import { AttendanceQueueProvider } from './offline/queue-provider';
import { RollCallScreen } from './ui/roll-call-screen';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const WS = { id: '00000000-0000-4000-8000-0000000007a1', code: 'RN7', name: 'RN7 nord' };
const DAY = `${BASE}/worksites/${WS.id}/attendance/${siteDay()}`;
const VALIDATED = '2026-12-05T08:00:00Z';
const PERHAPS = 'Pas de réponse : c’est peut-être fait. Relisez le jour avant de recommencer.';
const dayOf = (present: boolean, validatedAt: string | null): IAttendanceDay => ({
  worksiteId: WS.id,
  date: siteDay(),
  validatedAt,
  validatedBy: null,
  entries: [{ workerId: 'w1', workerName: 'Sami Gharbi', qualification: null, present, hours: present ? 8 : 0, taskId: null, tasks: [], corrections: [] }],
});

let api: MockAdapter;
let renewals: MockAdapter;
let queries: QueryClient;
let view: Awaited<ReturnType<typeof render>>;
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn' });
  api.onGet(`${BASE}/my-worksites`).reply(200, [WS]);
  const permissions = [Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD, Permission.TIMESHEET_MANAGE, Permission.TIMESHEET_CORRECT];
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: [WS.id] }] });
});
afterEach(async () => {
  await view.unmount();
  queries.clear();
  api.restore();
  renewals.restore();
});

async function open() {
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  view = await render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <AttendanceQueueProvider>
          <I18nProvider accountLocale="fr" known>
            <RollCallScreen />
          </I18nProvider>
        </AttendanceQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const dayIs = (day: IAttendanceDay) => api.onGet(DAY).reply(200, day);
const validations = () => api.history.post.filter((call) => call.url?.endsWith('/validate')).length;

describe('a validation with no answer', () => {
  const validate = async () => {
    await fireEvent.press(await screen.findByText('Valider le pointage'));
    await fireEvent.press(screen.getByText('Confirmer'));
  };

  it('done all the same: the day read again says it — never « nothing recorded »', async () => {
    dayIs(dayOf(true, null));
    api.onPost(`${DAY}/validate`).reply(() => {
      dayIs(dayOf(true, VALIDATED));
      return Promise.reject(Object.assign(new Error('timeout'), { isAxiosError: true, code: 'ECONNABORTED' }));
    });
    await open();
    await validate();
    expect(await screen.findByText('Le jour est relu : le pointage est bien validé.')).toBeTruthy();
    expect(screen.queryByText(/rien n’est enregistré|peut-être/)).toBeNull();
    expect(validations()).toBe(1);
  });

  it.each([
    ['a timeout', (url: string) => api.onPost(url).timeout()],
    ['a connection cut', (url: string) => api.onPost(url).networkError()],
    ['a server error', (url: string) => api.onPost(url).reply(502)],
  ])('%s, and not done: said once read again, and it may be pressed again', async (_what, fail) => {
    dayIs(dayOf(true, null));
    fail(`${DAY}/validate`);
    await open();
    await validate();
    expect(await screen.findByText('Le jour est relu : il n’est pas validé. Vous pouvez recommencer.')).toBeTruthy();
    expect(screen.getByText('Valider le pointage')).toBeTruthy();
    expect(screen.queryByText('Confirmer')).toBeNull();
  });

  it.each([
    ['no answer either: the phone’s copy settles nothing', () => api.onGet(DAY).networkError()],
    ['a server error', () => api.onGet(DAY).reply(500)],
  ])('read again, %s: still « perhaps », nothing to press but to read', async (_what, silent) => {
    dayIs(dayOf(true, null));
    api.onPost(`${DAY}/validate`).reply(() => {
      silent();
      return [504, {}];
    });
    await open();
    await validate();
    expect(await screen.findByText(PERHAPS)).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Relire le jour' }).props.accessibilityState?.disabled).toBeFalsy());
    expect(screen.queryByText('Valider le pointage')).toBeNull();
    expect(screen.getByLabelText('Sami Gharbi, présent').props.accessibilityState).toMatchObject({ disabled: true });

    dayIs(dayOf(true, VALIDATED));
    await fireEvent.press(screen.getByText('Relire le jour'));
    expect(await screen.findByText('Le jour est relu : le pointage est bien validé.')).toBeTruthy();
    expect(screen.queryByText(PERHAPS)).toBeNull();
    expect(validations()).toBe(1);
  });

  it('a reading begun before it, and come meanwhile, settles nothing', async () => {
    dayIs(dayOf(true, null));
    api.onPost(`${DAY}/validate`).reply(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      await act(async () => void queries.setQueryData(attendanceKeys.day(WS.id, siteDay()), (read: object | undefined) => ({ ...read })));
      api.onGet(DAY).reply(500);
      return [504, {}];
    });
    await open();
    await validate();
    expect(await screen.findByText(PERHAPS)).toBeTruthy();
    expect(screen.queryByText(/Le jour est relu/)).toBeNull();
  });

  it('refused: what was refused, and the day not read again', async () => {
    dayIs(dayOf(true, null));
    api.onPost(`${DAY}/validate`).reply(403, {});
    await open();
    await screen.findByText('Valider le pointage');
    const read = api.history.get.filter((call) => call.url?.includes('/attendance/')).length;
    await validate();
    expect(await screen.findByText('Ce pointage n’est pas modifiable depuis votre compte.')).toBeTruthy();
    expect(screen.queryByText(PERHAPS)).toBeNull();
    expect(api.history.get.filter((call) => call.url?.includes('/attendance/'))).toHaveLength(read);
  });
});

describe('a correction with no answer', () => {
  const REASON = 'Motif de la correction';
  const correct = async () => {
    await fireEvent.press(await screen.findByLabelText('Sami Gharbi, absent'));
    await fireEvent.changeText(screen.getByLabelText(REASON), 'Arrivé à 9 h');
    await fireEvent.press(screen.getByText('Corriger'));
  };

  it('done all the same: the day read again says it, the window closes, one correction sent', async () => {
    dayIs(dayOf(false, VALIDATED));
    api.onPut(`${DAY}/workers/w1`).reply(() => {
      dayIs(dayOf(true, VALIDATED));
      return [504, {}];
    });
    await open();
    await correct();
    expect(await screen.findByText('Le jour est relu : \u2068Sami Gharbi\u2069 est bien présent.')).toBeTruthy();
    expect(screen.queryByLabelText(REASON)).toBeNull();
    expect(api.history.put).toHaveLength(1);
    // Another one opens as ever.
    await fireEvent.press(screen.getByLabelText('Sami Gharbi, présent'));
    expect(screen.getByLabelText(REASON).props.value).toBe('');
    expect(screen.queryByText(/Le jour est relu/)).toBeNull();
  });

  it('not known: not sent again before the day is read; then, not done, sent again with its reason', async () => {
    dayIs(dayOf(false, VALIDATED));
    api.onPut(`${DAY}/workers/w1`).replyOnce(() => {
      api.onGet(DAY).reply(500);
      return [504, {}];
    });
    await open();
    await correct();
    expect((await screen.findAllByText(PERHAPS)).length).toBeGreaterThan(0);
    expect(screen.queryByText('Corriger')).toBeNull();
    expect(screen.getByLabelText(REASON).props.value).toBe('Arrivé à 9 h');

    dayIs(dayOf(false, VALIDATED));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Relire le jour' })[0]!.props.accessibilityState?.disabled).toBeFalsy());
    await fireEvent.press(screen.getAllByText('Relire le jour').at(-1)!);
    expect((await screen.findAllByText('Le jour est relu : la correction n’y est pas. Vous pouvez recommencer.')).length).toBeGreaterThan(0);
    api.onPut(`${DAY}/workers/w1`).reply(200, dayOf(true, VALIDATED));
    await fireEvent.press(screen.getByText('Corriger'));
    await waitFor(() => expect(screen.queryByLabelText(REASON)).toBeNull());
    expect(api.history.put.map((call) => JSON.parse(call.data as string) as unknown)).toEqual(Array(2).fill({ present: true, reason: 'Arrivé à 9 h' }));
    expect(screen.queryByText(/Le jour est relu/)).toBeNull();
  });

  it('left without knowing: the « perhaps » stays on the day, and nobody is corrected before it is read', async () => {
    dayIs(dayOf(false, VALIDATED));
    api.onPut(`${DAY}/workers/w1`).reply(() => {
      api.onGet(DAY).reply(500);
      return [504, {}];
    });
    await open();
    await correct();
    await screen.findAllByText(PERHAPS);
    await waitFor(() => expect(screen.getByText('Annuler')).toBeTruthy());
    await fireEvent.press(screen.getByText('Annuler'));
    expect(screen.queryByLabelText(REASON)).toBeNull();
    expect(screen.getByText(PERHAPS)).toBeTruthy();
    expect(screen.getByLabelText('Sami Gharbi, absent').props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('the day refused when read again — the right gone: the day leaves the screen', async () => {
    dayIs(dayOf(false, VALIDATED));
    api.onPut(`${DAY}/workers/w1`).reply(() => {
      api.onGet(DAY).reply(404, {});
      return [504, {}];
    });
    await open();
    await correct();
    expect(await screen.findByText('Ce chantier n’est plus dans vos chantiers.')).toBeTruthy();
    expect(screen.queryByLabelText(/Sami Gharbi/)).toBeNull();
  });
});

describe('what may have been done', () => {
  it('a request gone without an answer, a server that broke — not a refusal, nor what never left', async () => {
    for (const error of [new NetworkError(true), new NetworkError(false), new ApiError(500, 'x'), new ApiError(504, 'x'), new ApiError(408, 'x')]) {
      expect(perhapsDone(error)).toBe(true);
    }
    for (const error of [new NetworkError(false, false), new ApiError(400, 'x'), new ApiError(403, 'x'), new ApiError(409, 'x'), new ApiError(429, 'x'), new SessionChangedError(), new Error('x')]) {
      expect(perhapsDone(error)).toBe(false);
    }
  });
});
