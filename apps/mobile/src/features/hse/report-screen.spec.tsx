import AsyncStorage from '@react-native-async-storage/async-storage';
import { HSE_ERRORS, Permission, type IAttendanceDay, type IMyWorksite } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { siteDay } from '@/features/attendance/model/attendance';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { dayOf } from '@/shared/lib/site-day';
import { resumeWrites } from '@/shared/offline/outbox';
import { resetMocks, router } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { keepDay } from '@/features/attendance/offline/storage';
import { formatDay } from '@/features/journal/model/day';
import { occurredAtOf, siteClock } from './model/occurred';
import { HseQueueProvider } from './offline/queue-provider';
import { ReportScreen } from './ui/report-screen';
import AddSheet from '@/app/compose';

let mockReady = false;
jest.mock('./hse-ready', () => ({
  get HSE_READY() {
    return mockReady;
  },
}));
let mockKeys = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-${String((mockKeys += 1)).padStart(12, '0')}` }));
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const WS = '00000000-0000-4000-8000-00000000a001';
const W1 = '00000000-0000-4000-8000-000000007731';
const W2 = '00000000-0000-4000-8000-000000007732';
const W3 = '00000000-0000-4000-8000-000000007733';
const WS2 = '00000000-0000-4000-8000-00000000a002';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };
const URL = `${BASE}/worksites/${WS}/hse-events`;
const DAY_URL = `${BASE}/worksites/${WS}/attendance/${siteDay()}`;
const worksite: IMyWorksite = { id: WS, code: 'RN7', name: 'RN7 nord', client: null, plannedStartDate: null, plannedEndDate: null, health: 'ok', progress: 0, plannedProgress: 0, delayDays: 0, phases: [], nextSteps: [], memberCount: 2 };
const member = (workerId: string, workerName: string) => ({ workerId, workerName, qualification: 'Manœuvre', present: true, hours: 8, taskId: null, tasks: [], corrections: [] });
const day: IAttendanceDay = { worksiteId: WS, date: siteDay(), validatedAt: null, validatedBy: null, entries: [member(W1, 'Hedi Jaziri'), member(W2, 'Sami Gharbi')] };
const access = (permissions: Permission[]) => ({ accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: [WS] }] });

/** The next report sent is refused for its key, as another author's. */
let refuseFirst = false;
/** Every report sent is refused for good, as too old. */
let tooOld = false;
let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  mockKeys = 0;
  // The screen opens only with the flag: the queue is mounted under it.
  mockReady = true;
  await AsyncStorage.clear();
  goOnline();
  resumeWrites();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/me/access`).reply(200, access([Permission.WORKSITE_READ, Permission.HSE_REPORT, Permission.TIMESHEET_READ]));
  api.onGet(`${BASE}/my-worksites`).reply(200, [worksite]);
  api.onGet(DAY_URL).reply(200, day);
  refuseFirst = false;
  tooOld = false;
  api.onPost(URL).reply(() => {
    if (tooOld) {
      return [400, { statusCode: 400, message: 'x', errors: [{ field: 'occurredAt', code: HSE_ERRORS.occurredTooLongAgo, message: 'x' }] }];
    }
    if (refuseFirst) {
      refuseFirst = false;
      return [409, { statusCode: 409, message: 'x', errors: [{ field: 'requestId', code: HSE_ERRORS.requestIdTaken, message: 'x' }] }];
    }
    return [201, { id: 'e1' }];
  });
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

async function open() {
  const view = await render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <HseQueueProvider>
          <I18nProvider accountLocale="fr" known>
            <ReportScreen />
          </I18nProvider>
        </HseQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  await screen.findByText('Envoyer la déclaration');
  return view;
}
const posted = () => api.history.post.filter((request) => request.url?.endsWith('/hse-events')).map((request) => JSON.parse(request.data as string) as Record<string, unknown>);
const describeIt = async (words: string) => fireEvent.changeText(screen.getByLabelText('Ce qui s’est passé'), words);

describe('a safety report from the « + » (docs/36 §4)', () => {
  it('a near miss: three fields — no victim, no severity asked or sent', async () => {
    const view = await open();
    await fireEvent.press(screen.getByText('Presqu’accident'));
    expect(screen.queryByText('Qui a été blessé')).toBeNull();
    await describeIt('  Une planche tombée, personne dessous.  ');
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toEqual({ requestId: expect.any(String), kind: 'near_miss', occurredAt: occurredAtOf(siteDay(), siteClock(new Date())), description: 'Une planche tombée, personne dessous.' });
    expect(await screen.findByText(/Déclaration enregistrée/)).toBeTruthy();
    await view.unmount();
  });

  it('an accident: the victims picked from the day’s team, never typed, and how serious — said before it goes', async () => {
    const view = await open();
    await describeIt('Coupure à la main.');
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(await screen.findByText('Choisissez qui a été blessé : de 1 à 10.')).toBeTruthy();
    await fireEvent.press(await screen.findByText('Sami Gharbi'));
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(await screen.findByText('Dites la gravité.')).toBeTruthy();
    expect(posted()).toEqual([]);
    await fireEvent.press(screen.getByText('Soins sur place'));
    await fireEvent.press(screen.getByText('Plus de détails'));
    await fireEvent.changeText(screen.getByLabelText('Où (PK, dépôt…)'), 'PK 2+300');
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ kind: 'accident', victims: [W2], severity: 'first_aid', place: 'PK 2+300' });
    expect(JSON.stringify(posted())).not.toMatch(/Sami/);
    await view.unmount();
  });

  it('the day’s team unreadable: an accident cannot be reported from here — a near miss can', async () => {
    api.onGet(DAY_URL).reply(403, { statusCode: 403, message: 'x' });
    const view = await open();
    expect(await screen.findByText(/L’équipe du jour n’a pas pu être lue/)).toBeTruthy();
    await describeIt('Chute de plain-pied.');
    await fireEvent.press(screen.getByText('Soins sur place'));
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(await screen.findByText('Choisissez qui a été blessé : de 1 à 10.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Presqu’accident'));
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    await waitFor(() => expect(posted()).toEqual([expect.objectContaining({ kind: 'near_miss' })]));
    await view.unmount();
  });

  it('when: a bad time said, a future one refused before it goes; past five days, a warning', async () => {
    const view = await open();
    await fireEvent.press(screen.getByText('Presqu’accident'));
    await describeIt('Engin trop près de la tranchée.');
    await fireEvent.changeText(screen.getByLabelText('Heure (par exemple 08:30)'), '8h30');
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(await screen.findByText('L’heure s’écrit en heures et minutes, par exemple 08:30.')).toBeTruthy();
    expect(screen.queryByText(/Plus de 5 jours/)).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Heure (par exemple 08:30)'), '08:30');
    await fireEvent.press(screen.getByText(new RegExp(String(Number(dayOf(new Date(), 6).slice(8))))));
    expect(await screen.findByText(/Plus de 5 jours/)).toBeTruthy();
    expect(posted()).toEqual([]);
    await view.unmount();
  });

  it('a refusal stays on the phone, readable: « Recommencer » only for a key taken, « Retirer » always', async () => {
    refuseFirst = true;
    const view = await open();
    await fireEvent.press(screen.getByText('Presqu’accident'));
    await describeIt('Câble arraché par la pelle.');
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(await screen.findByText(/déjà été envoyée autrement/)).toBeTruthy();
    expect(screen.getByText('Câble arraché par la pelle.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Recommencer'));
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted()[1]!.requestId).not.toBe(posted()[0]!.requestId);
    await waitFor(() => expect(screen.queryByText('Câble arraché par la pelle.')).toBeNull());
    await view.unmount();
  });

  it('too old for the app: « Retirer » only — starting again would be refused the same — and taken off the phone', async () => {
    tooOld = true;
    const view = await open();
    await fireEvent.press(screen.getByText('Presqu’accident'));
    await describeIt('Tranchée non blindée, signalée trop tard.');
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(await screen.findByText('Trop ancienne pour l’app : donnez-la au conducteur.')).toBeTruthy();
    expect(screen.queryByText('Recommencer')).toBeNull();
    await fireEvent.press(screen.getByText('Retirer du téléphone'));
    await waitFor(() => expect(screen.queryByText('Tranchée non blindée, signalée trop tard.')).toBeNull());
    expect(posted()).toHaveLength(1);
    await view.unmount();
  });

  it('without timesheet:read: the roll call never asked, an accident not from here — why said', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.WORKSITE_READ, Permission.HSE_REPORT]));
    const view = await render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SessionProvider>
          <HseQueueProvider>
            <I18nProvider accountLocale="fr" known>
              <ReportScreen />
            </I18nProvider>
          </HseQueueProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('L’équipe du jour vient du pointage, que vous ne pouvez pas lire sur ce chantier : un accident ne peut pas être déclaré d’ici. Un presqu’accident, si.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.history.get.filter((request) => request.url?.includes('/attendance/'))).toEqual([]);
    await view.unmount();
  });

  it('no worksite where the account may report: said, nothing to fill', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.WORKSITE_READ]));
    const view = await render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SessionProvider>
          <HseQueueProvider>
            <I18nProvider accountLocale="fr" known>
              <ReportScreen />
            </I18nProvider>
          </HseQueueProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Aucun chantier où vous pouvez déclarer un accident.')).toBeTruthy();
    expect(screen.queryByText('Envoyer la déclaration')).toBeNull();
    await view.unmount();
  });
});

describe('the team proposed: the chosen worksite’s, on the chosen day — read briefly, never kept', () => {
  const villa: IMyWorksite = { ...worksite, id: WS2, code: 'VG', name: 'Villa Gammarth' };
  const yesterday = dayOf(new Date(), 1);

  it('another worksite chosen: the hurt picked on the first are dropped — never sent with the second', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions: [Permission.HSE_REPORT, Permission.TIMESHEET_READ], allWorksites: false, worksiteIds: [WS, WS2] }] });
    api.onGet(`${BASE}/my-worksites`).reply(200, [worksite, villa]);
    api.onGet(`${BASE}/worksites/${WS2}/attendance/${siteDay()}`).reply(200, { ...day, worksiteId: WS2, entries: [member(W3, 'Nabil Trabelsi')] });
    const view = await open();
    await fireEvent.press(screen.getByText('RN7 nord'));
    await fireEvent.press(await screen.findByText('Sami Gharbi'));
    await fireEvent.press(screen.getByText('Villa Gammarth'));
    expect(await screen.findByText('Nabil Trabelsi')).toBeTruthy();
    await describeIt('Chute dans la fouille.');
    await fireEvent.press(screen.getByText('Soins sur place'));
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(await screen.findByText('Choisissez qui a été blessé : de 1 à 10.')).toBeTruthy();
    expect(posted()).toEqual([]);
    await fireEvent.press(screen.getByText('Nabil Trabelsi'));
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(api.history.post[0]!.url).toContain(WS2);
    expect(posted()[0]).toMatchObject({ victims: [W3] });
    await view.unmount();
  });

  it('the day or worksite already chosen, touched again: the hurt stay', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions: [Permission.HSE_REPORT, Permission.TIMESHEET_READ], allWorksites: false, worksiteIds: [WS, WS2] }] });
    api.onGet(`${BASE}/my-worksites`).reply(200, [worksite, villa]);
    const view = await open();
    await fireEvent.press(screen.getByText('RN7 nord'));
    await fireEvent.press(await screen.findByText('Sami Gharbi'));
    await fireEvent.press(screen.getByText('RN7 nord'));
    await fireEvent.press(screen.getByText(formatDay(siteDay(), 'fr')));
    await describeIt('Chute dans la fouille.');
    await fireEvent.press(screen.getByText('Soins sur place'));
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ victims: [W2] });
    await view.unmount();
  });

  it('another day chosen: that day’s team, the hurt chosen again', async () => {
    api.onGet(`${BASE}/worksites/${WS}/attendance/${yesterday}`).reply(200, { ...day, date: yesterday, entries: [member(W3, 'Nabil Trabelsi')] });
    const view = await open();
    await fireEvent.press(await screen.findByText('Sami Gharbi'));
    await fireEvent.press(screen.getByText(formatDay(yesterday, 'fr')));
    expect(await screen.findByText('Nabil Trabelsi')).toBeTruthy();
    expect(screen.queryByText('Sami Gharbi')).toBeNull();
    await describeIt('Chute dans la fouille.');
    await fireEvent.press(screen.getByText('Soins sur place'));
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(await screen.findByText('Choisissez qui a été blessé : de 1 à 10.')).toBeTruthy();
    expect(posted()).toEqual([]);
    await view.unmount();
  });

  it('opening the screen writes nothing of the day on the phone; offline, the day the roll call kept is read, not written', async () => {
    const view = await open();
    expect(await screen.findByText('Sami Gharbi')).toBeTruthy();
    const raw = JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));
    expect(raw).not.toMatch(/Sami|Hedi|attendance/);
    await view.unmount();

    await keepDay(ME.id, day);
    const dayKeys = async () => (await AsyncStorage.getAllKeys()).filter((key) => key.includes('attendance'));
    const before = await AsyncStorage.multiGet(await dayKeys());
    api.onGet(DAY_URL).networkError();
    const offline = await open();
    expect(await screen.findByText('Hedi Jaziri')).toBeTruthy();
    // The kept day read as it was — not written again, nothing added.
    expect(await AsyncStorage.multiGet(await dayKeys())).toEqual(before);
    await offline.unmount();
  });
});

describe('the « + » entry', () => {
  it('closed: « Signaler un problème » stays « Bientôt », disabled; open: it leads to the report', async () => {
    mockReady = false;
    const closed = await render(
      <I18nProvider accountLocale="fr" known>
        <AddSheet />
      </I18nProvider>,
    );
    expect(screen.getAllByText('Bientôt')).toHaveLength(2);
    expect(screen.getByText('Signaler un problème').parent?.parent?.props.accessibilityState).toEqual({ disabled: true });
    await closed.unmount();
    mockReady = true;
    const open = await render(
      <I18nProvider accountLocale="fr" known>
        <AddSheet />
      </I18nProvider>,
    );
    expect(screen.queryByText('Bientôt')).toBeNull();
    await fireEvent.press(screen.getByText('Signaler un problème'));
    expect(router.push).toHaveBeenCalledWith('/hse');
    await fireEvent.press(screen.getByText('Causerie sécurité'));
    expect(router.push).toHaveBeenLastCalledWith('/safety-talk');
    await open.unmount();
    mockReady = false;
  });
});
