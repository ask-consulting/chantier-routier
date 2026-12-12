import { I18nProvider } from '@/shared/i18n/i18n-provider';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Dimensions, PixelRatio, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { ApiError, Locale, Permission, type IAttendanceDay, type IAttendanceEntry } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient, NetworkError, sessionClient } from '@/shared/api/http-client';
import { SessionProvider } from '@/features/session/session-provider';
import { resetMocks, router, searchParams } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { forgetWorksite, lastWorksite } from './last-worksite';
import { translate } from '@/shared/i18n/i18n';
import { attendanceError, dayLabel, readError, reasonError, siteDay } from './model/attendance';
import { AttendanceQueueProvider } from './offline/queue-provider';
import { RollCallScreen } from './ui/roll-call-screen';
import { largeTextProblems } from '@/test/large-text';
import { pendingWrites } from '@/shared/offline/outbox';
import { pressTwice } from '@/test/press-twice';

/** Switched off, the position at roll call never touches the location (docs/31). */
const mockLocation = { getForegroundPermissionsAsync: jest.fn(), requestForegroundPermissionsAsync: jest.fn(), getCurrentPositionAsync: jest.fn(), Accuracy: { Balanced: 3 } };
jest.mock('expo-location', () => mockLocation);
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn' };
const WS1 = { id: '00000000-0000-4000-8000-0000000007a1', code: 'RN7', name: 'RN7 nord' };
const WS2 = { id: '00000000-0000-4000-8000-0000000007a2', code: 'RR117', name: 'RR117 Sousse' };
const TODAY = siteDay();

/** A name in a sentence shown: isolated, first strong. */
const isolated = (name: string) => `${String.fromCharCode(0x2068)}${name}${String.fromCharCode(0x2069)}`;

/** The foreman's rights on the given worksites: record and validate; correcting is the office's. */
const grant = (permissions: Permission[], worksiteIds = [WS1.id, WS2.id]) => ({
  accesses: [{ profileId: 'p1', profileName: 'Chef de chantier', permissions, allWorksites: false, worksiteIds }],
});
const FOREMAN = [Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD, Permission.TIMESHEET_MANAGE];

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

const dayOf = (entries: IAttendanceEntry[], validatedAt: string | null = null): IAttendanceDay => ({
  worksiteId: WS1.id,
  date: TODAY,
  validatedAt,
  validatedBy: validatedAt ? 'u1' : null,
  entries,
});

const DAY_URL = `/worksites/${WS1.id}/attendance/${TODAY}`;

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  // A session kept on the phone, renewed at start-up.
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

type AccessAnswer = () => Promise<[number, unknown]>;

async function open(permissions: Permission[] = FOREMAN, worksites = [WS1], locale: 'fr' | 'ar' = 'fr', access?: AccessAnswer) {
  if (access) {
    api.onGet(`${BASE}/me/access`).reply(access);
  } else {
    api.onGet(`${BASE}/me/access`).reply(200, grant(permissions));
  }
  api.onGet(`${BASE}/my-worksites`).reply(200, worksites);
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <AttendanceQueueProvider>
          <I18nProvider accountLocale={locale} known>
            <RollCallScreen />
          </I18nProvider>
        </AttendanceQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  return queries;
}

/** Every PUT of the roll call, in order: who, and what was sent. */
const puts = () =>
  api.history.put.map((call) => ({ url: call.url, body: JSON.parse(call.data as string) as Record<string, unknown> }));

describe('the roll call, on the API', () => {
  it('shows the day of the only worksite, and records a tap', async () => {
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf([entry('w1', 'Hedi Jaziri'), entry('w2', 'Sami Gharbi')]));
    api
      .onPut(`${BASE}${DAY_URL}/workers/w1`)
      .reply((config) =>
        config.headers?.Authorization === 'Bearer access-1'
          ? [200, dayOf([entry('w1', 'Hedi Jaziri', { present: true, hours: 8 }), entry('w2', 'Sami Gharbi')])]
          : [401, {}],
      );
    await open();

    expect(await screen.findByText('0 / 2')).toBeTruthy();
    expect(screen.getByText(new RegExp(dayLabel(TODAY)))).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Hedi Jaziri, pas encore pointé'));

    await waitFor(() => expect(screen.getByText('1 / 2')).toBeTruthy());
    expect(screen.getByLabelText('Hedi Jaziri, présent')).toBeTruthy();
    // The task is left to the API: the worker's only one, deduced.
    expect(puts()).toEqual([{ url: `${DAY_URL}/workers/w1`, body: { present: true } }]);
  });

  it('says the whole roll call in Arabic, nothing left in French — the day, the buttons, the rows, a refusal', async () => {
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf([entry('w1', 'Hedi Jaziri'), entry('w2', 'Sami Gharbi')]));
    api.onPut(`${BASE}${DAY_URL}/workers/w1`).reply(403, { message: 'This day was validated' });
    await open(FOREMAN, [WS1], 'ar');

    expect(await screen.findByText('0 / 2')).toBeTruthy();
    expect(screen.getByText(new RegExp(dayLabel(TODAY, 'ar')))).toBeTruthy();
    expect(screen.getByText('الحاضرين')).toBeTruthy();
    expect(screen.getByText('الكل حاضرين')).toBeTruthy();
    expect(screen.getByText('صادق على الحضور')).toBeTruthy();
    expect(screen.getAllByText('باش يتسجّل')).toHaveLength(2);
    expect(screen.getByLabelText('بطاقة Hedi Jaziri')).toBeTruthy();
    // A Latin name in the Arabic screen, and its qualification: on the screen's side, against the avatar — `left`, swapped under RTL (#616).
    for (const shown of [screen.getByText('Hedi Jaziri'), screen.getAllByText('Manœuvre')[0]!]) {
      expect(StyleSheet.flatten(shown.props.style)).toMatchObject({ textAlign: 'left' });
    }

    await fireEvent.press(screen.getByLabelText('Hedi Jaziri, مازال ما تسجّلش'));
    // Refused: said in Arabic under the row, from the key the queue keeps.
    expect(await screen.findByText('الحضور هذا ما يتبدّلش من حسابك.')).toBeTruthy();
    for (const french of [/présent/i, /pointage/i, /Tous/, /À pointer/, /Fiche de/, /modifiable/]) {
      expect(screen.queryAllByText(french)).toEqual([]);
    }
  });

  it('asks nothing of one who marks without reading the roll call — the route wants timesheet:read', async () => {
    await open([Permission.TIMESHEET_RECORD, Permission.TIMESHEET_MANAGE]);
    expect(await screen.findByText('Vous n’avez pas le droit de lire le pointage de ce chantier. Demandez-le au bureau.')).toBeTruthy();
    expect(screen.getByText('Pointage du jour')).toBeTruthy();
    expect(api.history.get.some((call) => (call.url ?? '').includes('/attendance/'))).toBe(false);
  });

  it('says it is reading the rights while they are read — never « not allowed », nor the day asked', async () => {
    let answer: (value: [number, unknown]) => void = () => undefined;
    await open([Permission.TIMESHEET_RECORD], [WS1], 'fr', () => new Promise((resolve) => (answer = resolve)));
    expect(await screen.findByText('Lecture de vos droits…')).toBeTruthy();
    expect(screen.queryByText(/pas le droit de lire le pointage/)).toBeNull();
    await act(async () => answer([200, grant([Permission.TIMESHEET_RECORD])]));
    // Read now, and without timesheet:read: said, and only then.
    expect(await screen.findByText(/pas le droit de lire le pointage/)).toBeTruthy();
    expect(api.history.get.some((call) => (call.url ?? '').includes('/attendance/'))).toBe(false);
  });

  it('says the rights could not be read, never « not allowed », and reads them again on Réessayer', async () => {
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf([entry('w1', 'Hedi Jaziri')]));
    let fails = true;
    await open(FOREMAN, [WS1], 'fr', async () => (fails ? [500, {}] : [200, grant(FOREMAN)]));
    expect(await screen.findByText('Vos droits n’ont pas pu être lus.')).toBeTruthy();
    expect(screen.queryByText(/pas le droit de lire le pointage/)).toBeNull();
    fails = false;
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText('0 / 1')).toBeTruthy();
  });

  it('says it in Arabic in the Arabic app — the title too', async () => {
    await open([Permission.TIMESHEET_RECORD], [WS1], 'ar');
    expect(await screen.findByText('ما عندكش الحق تقرا الحضور متاع الحضيرة هذي. اطلبو من البيرو.')).toBeTruthy();
    expect(screen.getByText('الحضور متاع اليوم')).toBeTruthy();
    expect(screen.queryByText('Pointage du jour')).toBeNull();
  });

  it('pressed twice in the same instant: present, never back to absent — the same word each time', async () => {
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf([entry('w1', 'Hedi Jaziri')]));
    api.onPut(new RegExp('/attendance/')).reply(200, dayOf([entry('w1', 'Hedi Jaziri', { present: true })]));
    const view = await open();
    await screen.findByText('0 / 1');
    await pressTwice(screen.getByText('Hedi Jaziri'));
    expect(await screen.findByText('1 / 1')).toBeTruthy();
    await waitFor(() => expect(pendingWrites()).toBe(0));
    expect(new Set(api.history.put.map((call) => (JSON.parse(call.data as string) as { present: boolean }).present))).toEqual(new Set([true]));
    await view.unmount();
  });

  it('opens a worker’s month beside the row, without recording anything', async () => {
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf([entry('w1', 'Hedi Jaziri')]));
    await open();
    await screen.findByText('0 / 1');

    await fireEvent.press(screen.getByLabelText('Fiche de Hedi Jaziri'));

    expect(router.push).toHaveBeenCalledWith({ pathname: '/team/[id]', params: { id: 'w1', worksite: WS1.id } });
    expect(api.history.put).toHaveLength(0);
    expect(screen.getByText('0 / 1')).toBeTruthy();
  });

  it('keeps the worksite chosen by this account, and forgets one the account is no longer on', async () => {
    api.onGet(new RegExp(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a\\d/attendance/`)).reply(200, dayOf([entry('w1', 'Hedi Jaziri')]));
    await open(FOREMAN, [WS1, WS2]);

    expect(await screen.findByText('Choisissez le chantier à pointer.')).toBeTruthy();
    await fireEvent.press(screen.getByText(WS2.name));
    await screen.findByText('0 / 1');
    expect(await lastWorksite(ME.id)).toBe(WS2.id);
    // Another account never gets it.
    expect(await lastWorksite('u2')).toBeNull();
  });

  it('does not reopen on a worksite that is no longer the person’s', async () => {
    mockStore.set('chantia.attendance.worksite', JSON.stringify({ accountId: ME.id, worksiteId: 'ws-gone' }));
    await open(FOREMAN, [WS1, WS2]);
    expect(await screen.findByText('Choisissez le chantier à pointer.')).toBeTruthy();
    expect(api.history.get.some((call) => call.url?.includes('/attendance/'))).toBe(false);
  });

  it('opens on the worksite it was sent from, over the one kept', async () => {
    mockStore.set('chantia.attendance.worksite', JSON.stringify({ accountId: ME.id, worksiteId: WS1.id }));
    searchParams.worksite = WS2.id;
    api.onGet(new RegExp(`/worksites/${WS2.id}/attendance/`)).reply(200, { ...dayOf([entry('w1', 'Hedi Jaziri')]), worksiteId: WS2.id });
    await open(FOREMAN, [WS1, WS2]);
    expect(await screen.findByText('0 / 1')).toBeTruthy();
    const read = api.history.get.filter((call) => call.url?.includes('/attendance/')).map((call) => call.url);
    // Today's, then the days before it for « comme hier »: all of that worksite, none of the other.
    expect(read[0]).toBe(`/worksites/${WS2.id}/attendance/${TODAY}`);
    expect(read.every((url) => url?.startsWith(`/worksites/${WS2.id}/`))).toBe(true);
  });

  it('does not open a worksite it was sent that is not the person’s', async () => {
    searchParams.worksite = 'ws-other';
    await open(FOREMAN, [WS1, WS2]);
    expect(await screen.findByText('Choisissez le chantier à pointer.')).toBeTruthy();
    expect(api.history.get.some((call) => call.url?.includes('/attendance/'))).toBe(false);
  });

  it('opens the only worksite left, even when the one kept is gone', async () => {
    mockStore.set('chantia.attendance.worksite', JSON.stringify({ accountId: ME.id, worksiteId: 'ws-gone' }));
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf([entry('w1', 'Hedi Jaziri')]));
    await open(FOREMAN, [WS1]);
    expect(await screen.findByText('0 / 1')).toBeTruthy();
  });

  it('asks which task when a worker is on several, and sends the one chosen', async () => {
    const tasks = [
      { id: 't1', label: 'Couche de base' },
      { id: 't2', label: 'Bordures' },
    ];
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf([entry('w1', 'Hedi Jaziri', { present: true, hours: 8, tasks })]));
    api.onPut(`${BASE}${DAY_URL}/workers/w1`).reply(200, dayOf([entry('w1', 'Hedi Jaziri', { present: true, hours: 8, tasks, taskId: 't2' })]));
    await open();

    await fireEvent.press(await screen.findByText('Bordures'));

    await waitFor(() => expect(screen.getByText(`Manœuvre · ${isolated('Bordures')}`)).toBeTruthy());
    expect(puts()).toEqual([{ url: `${DAY_URL}/workers/w1`, body: { present: true, taskId: 't2' } }]);
  });

  it('says a refusal under the row, and shows what the API kept', async () => {
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf([entry('w1', 'Hedi Jaziri')]));
    api.onPut(`${BASE}${DAY_URL}/workers/w1`).reply(400, {
      message: 'whatever the API says',
      errors: [{ field: 'date', code: 'form.errors.attendanceInFuture', message: 'x' }],
    });
    await open();

    await fireEvent.press(await screen.findByLabelText('Hedi Jaziri, pas encore pointé'));

    expect(await screen.findByText('Ce jour n’est pas encore arrivé : on ne pointe pas à l’avance.')).toBeTruthy();
    expect(screen.getByLabelText('Hedi Jaziri, pas encore pointé')).toBeTruthy();
    expect(screen.queryByText('whatever the API says')).toBeNull();
  });

  it('validates after a confirmation that says who will be marked absent, then locks the day', async () => {
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf([entry('w1', 'Hedi Jaziri', { present: true, hours: 8 }), entry('w2', 'Sami Gharbi')]));
    api
      .onPost(`${BASE}${DAY_URL}/validate`)
      .reply(200, dayOf([entry('w1', 'Hedi Jaziri', { present: true, hours: 8 }), entry('w2', 'Sami Gharbi', { present: false, hours: 0 })], '2026-12-05T08:00:00Z'));
    await open();

    await fireEvent.press(await screen.findByText('Valider le pointage'));
    expect(screen.getByText(/1 personne pas encore pointée sera marquée absente/)).toBeTruthy();
    expect(api.history.post.filter((call) => call.url?.endsWith('/validate'))).toHaveLength(0);
    await fireEvent.press(screen.getByText('Confirmer'));

    expect(await screen.findByText(/Pointage validé\./)).toBeTruthy();
    expect(screen.getByText('1 présent sur 2.')).toBeTruthy();
    // The position at roll call switched off (docs/31): the request is as before, no body.
    expect(api.history.post.filter((call) => call.url?.endsWith('/validate')).map((call) => call.data)).toEqual([undefined]);
    for (const call of [mockLocation.getForegroundPermissionsAsync, mockLocation.requestForegroundPermissionsAsync, mockLocation.getCurrentPositionAsync]) {
      expect(call).not.toHaveBeenCalled();
    }
    // Locked for the foreman: no row to tap, no button.
    expect(screen.getByLabelText('Sami Gharbi, absent').props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.queryByText('Tous présents')).toBeNull();
    expect(screen.queryByText('Valider le pointage')).toBeNull();
  });

  it('says a refused validation again in the language chosen after it', async () => {
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf([entry('w1', 'Hedi Jaziri', { present: true, hours: 8 })]));
    api.onPost(`${BASE}${DAY_URL}/validate`).reply(403, { message: 'nope' });
    api.onGet(`${BASE}/me/access`).reply(200, grant(FOREMAN));
    api.onGet(`${BASE}/my-worksites`).reply(200, [WS1]);
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = (locale: 'fr' | 'ar') => (
      <QueryClientProvider client={queries}>
        <SessionProvider>
          <AttendanceQueueProvider>
            <I18nProvider accountLocale={locale} known>
              <RollCallScreen />
            </I18nProvider>
          </AttendanceQueueProvider>
        </SessionProvider>
      </QueryClientProvider>
    );
    const view = await render(tree('fr'));

    await fireEvent.press(await screen.findByText('Valider le pointage'));
    await fireEvent.press(screen.getByText('Confirmer'));
    expect(await screen.findByText('Ce pointage n’est pas modifiable depuis votre compte.')).toBeTruthy();

    await view.rerender(tree('ar'));
    expect(await screen.findByText('الحضور هذا ما يتبدّلش من حسابك.')).toBeTruthy();
    expect(screen.queryByText('Ce pointage n’est pas modifiable depuis votre compte.')).toBeNull();
  });

  it('shows no write to an account that may only read', async () => {
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf([entry('w1', 'Hedi Jaziri')]));
    await open([Permission.TIMESHEET_READ]);

    const row = await screen.findByLabelText('Hedi Jaziri, pas encore pointé');
    expect(row.props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.queryByText('Tous présents')).toBeNull();
    expect(screen.queryByText('Valider le pointage')).toBeNull();
    await fireEvent.press(row);
    expect(api.history.put).toHaveLength(0);
  });

  it('lets the office correct a validated day, only with a reason, kept with the correction', async () => {
    const validated = '2026-12-05T08:00:00Z';
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf([entry('w2', 'Sami Gharbi', { present: false, hours: 0 })], validated));
    api.onPut(`${BASE}${DAY_URL}/workers/w2`).reply(200, dayOf([entry('w2', 'Sami Gharbi', { present: true, hours: 8 })], validated));
    await open([...FOREMAN, Permission.TIMESHEET_CORRECT]);

    await fireEvent.press(await screen.findByLabelText('Sami Gharbi, absent'));
    expect(screen.getByText(`Marquer ${isolated('Sami Gharbi')} présent.`)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Motif de la correction'), '   ');
    await fireEvent.press(screen.getByText('Corriger'));
    expect(screen.getByText('Indiquez le motif de la correction.')).toBeTruthy();
    expect(api.history.put).toHaveLength(0);

    await fireEvent.changeText(screen.getByLabelText('Motif de la correction'), ' Arrivé à 9 h, oublié au pointage ');
    await fireEvent.press(screen.getByText('Corriger'));

    await waitFor(() => expect(screen.getByLabelText('Sami Gharbi, présent')).toBeTruthy());
    expect(puts()).toEqual([{ url: `${DAY_URL}/workers/w2`, body: { present: true, reason: 'Arrivé à 9 h, oublié au pointage' } }]);
    expect(screen.queryByLabelText('Motif de la correction')).toBeNull();
  });
  it('marks everybody not yet present, one after the other', async () => {
    const both = [entry('w1', 'Hedi Jaziri', { present: true, hours: 8 }), entry('w2', 'Sami Gharbi'), entry('w3', 'Ali Trabelsi', { present: false, hours: 0 })];
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf(both));
    api.onPut(new RegExp(`${BASE}${DAY_URL}/workers/`)).reply((config) => {
      const id = config.url!.split('/').pop()!;
      return [200, dayOf(both.map((one) => (one.workerId === id || one.present ? { ...one, present: true, hours: 8 } : one)))];
    });
    await open();

    await fireEvent.press(await screen.findByText('Tous présents'));

    await waitFor(() => expect(puts().map((call) => call.url)).toEqual([`${DAY_URL}/workers/w2`, `${DAY_URL}/workers/w3`]));
    expect(puts().every((call) => call.body.present === true)).toBe(true);
  });

  it('says no network when the worksites cannot be read, and reads them again on demand', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, grant(FOREMAN));
    api.onGet(`${BASE}/my-worksites`).networkErrorOnce();
    api.onGet(`${BASE}/my-worksites`).reply(200, []);
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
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

    expect(await screen.findByText(/Pas de réseau/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText('Aucun chantier en cours ou à venir ne vous est confié.')).toBeTruthy();
  });
});

describe('the roll call’s words and days', () => {
  it('takes the day on the worksite’s clock, not the phone’s', () => {
    // 23:30 UTC is already the next day in Tunisia (UTC+1).
    expect(siteDay(new Date('2026-12-04T23:30:00Z'))).toBe('2026-12-05');
    expect(siteDay(new Date('2026-12-04T22:59:00Z'))).toBe('2026-12-04');
    expect(dayLabel('2026-12-05')).toBe('samedi 5 décembre');
    expect(dayLabel('2026-12-05', 'ar')).not.toBe(dayLabel('2026-12-05'));
  });

  it('bounds a reason as the API does', () => {
    expect(reasonError('  ')).not.toBeNull();
    expect(reasonError('x'.repeat(201))).not.toBeNull();
    expect(reasonError('Oubli')).toBeNull();
  });

  it('says no network and a lock as keys, never the API’s message — each key said in both languages', () => {
    const said = [
      attendanceError(new NetworkError(false)),
      attendanceError(new ApiError(403, 'This day was validated')),
      attendanceError(new ApiError(500, 'boom')),
      attendanceError(new ApiError(404, 'Worksite with id x not found')),
      attendanceError(new NetworkError(true)),
      readError(new NetworkError(true)),
      readError(new NetworkError(false)),
      readError(new ApiError(404, 'x')),
      readError(new ApiError(500, 'x')),
      reasonError('  ')!,
      reasonError('x'.repeat(201))!,
    ];
    expect(said).toEqual([
      'attendance.errors.offline',
      'attendance.errors.notEditable',
      'attendance.errors.failed',
      'attendance.errors.worksiteGone',
      'attendance.errors.timeout',
      'attendance.read.timeout',
      'attendance.read.offline',
      'attendance.errors.worksiteGone',
      'attendance.read.failed',
      'attendance.errors.reasonRequired',
      'attendance.errors.reasonTooLong',
    ]);
    for (const key of said) {
      // A key missing from a language comes back as itself.
      expect(translate(Locale.FRENCH, key)).not.toBe(key);
      expect(translate(Locale.ARABIC, key)).not.toBe(key);
    }
    expect(translate(Locale.FRENCH, 'attendance.errors.notEditable')).toBe('Ce pointage n’est pas modifiable depuis votre compte.');
  });

  it('says a refusal kept before keys were, as it was written', () => {
    expect(translate(Locale.ARABIC, 'Ce pointage n’est pas modifiable depuis votre compte.')).toBe('Ce pointage n’est pas modifiable depuis votre compte.');
  });

  it('forgets the worksite chosen', async () => {
    mockStore.set('chantia.attendance.worksite', JSON.stringify({ accountId: ME.id, worksiteId: WS1.id }));
    await forgetWorksite();
    expect(await lastWorksite(ME.id)).toBeNull();
  });
});

describe('the roll call, with a larger text (fontScale 1.3 and 2)', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([1.3, 2])('at %s: nothing cut, nothing held small, every target 44 pt — the rows, the confirmation', async (scale) => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(scale);
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf([entry('w1', 'Hedi Jaziri', { present: true, hours: 8 }), entry('w2', 'Sami Gharbi')]));
    await open();
    await screen.findByText('Valider le pointage');
    expect(largeTextProblems()).toEqual([]);
    await fireEvent.press(screen.getByText('Valider le pointage'));
    expect(largeTextProblems()).toEqual([]);
  });

  it.each([1, 2])('at %s: the name keeps a width that grows with the text, and the state goes to the next line rather than over it', async (fontScale) => {
    const sizes = Dimensions.get('window');
    await act(async () => Dimensions.set({ window: { ...sizes, fontScale } }));
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf([entry('w1', 'Hedi Jaziri')]));
    await open();
    const name = await screen.findByText('Hedi Jaziri');
    expect(StyleSheet.flatten(name.parent!.props.style)).toMatchObject({ flexGrow: 1, flexShrink: 1, flexBasis: 64 * fontScale });
    expect(StyleSheet.flatten(screen.getByLabelText(/^Hedi Jaziri, /).props.style)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
    await act(async () => Dimensions.set({ window: sizes }));
  });

  it('a correction is written from the top of the screen, in a window that scrolls and answers at the first press', async () => {
    api.onGet(`${BASE}${DAY_URL}`).reply(200, dayOf([entry('w1', 'Hedi Jaziri', { present: true, hours: 8 })], '2026-12-01T16:00:00.000Z'));
    await open([...FOREMAN, Permission.TIMESHEET_CORRECT]);
    await fireEvent.press(await screen.findByLabelText(/^Hedi Jaziri, /));
    let around = screen.getByLabelText('Motif de la correction').parent;
    while (around && around.props.keyboardShouldPersistTaps === undefined) {
      around = around.parent;
    }
    expect(around?.props).toMatchObject({ keyboardShouldPersistTaps: 'handled', automaticallyAdjustKeyboardInsets: true });
    expect(StyleSheet.flatten(around!.props.contentContainerStyle).justifyContent).toBeUndefined();
    expect(largeTextProblems()).toEqual([]);
  });
});
