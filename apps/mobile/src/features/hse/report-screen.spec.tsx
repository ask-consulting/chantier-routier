import AsyncStorage from '@react-native-async-storage/async-storage';
import { HSE_ERRORS, HSE_LIMITS, Permission, type IAttendanceDay, type IMyWorksite } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { siteDay } from '@/features/attendance/model/attendance';
import { MY_ACCESS_KEY } from '@/features/session/use-permission';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { fr } from '@/shared/i18n/messages/fr';
import { dayOf } from '@/shared/lib/site-day';
import { resumeWrites } from '@/shared/offline/outbox';
import { holdClock } from '@/test/clock';
import { File, files } from '@/test/file-system';
import { manipulator, picked, resetMocks, router } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { fillPhone } from '@/test/phone-full';
import { hasPhoto } from '@/shared/offline/photo-store';
import type { QueuedReport } from './offline/queue';
import { readQueue } from './offline/storage';
import { keepDay } from '@/features/attendance/offline/storage';
import { formatDay } from '@/features/journal/model/day';
import { occurredAtOf, siteClock } from './model/occurred';
import { HseQueueProvider } from './offline/queue-provider';
import { ReportScreen } from './ui/report-screen';
import { fetchReportTeam } from './api';
import { useReportTeam } from './team';
import { Text } from 'react-native';
import { keep } from '@/shared/offline/device-store';
import AddSheet from '@/app/compose';

let mockReady = false;
jest.mock('./hse-ready', () => ({
  get HSE_READY() {
    return mockReady;
  },
}));
let mockKeys = 0;
jest.mock('expo-crypto', () => ({
  randomUUID: () => {
    // A test makes the phone fail with `NaN`.
    if (Number.isNaN(mockKeys)) throw new Error('no key');
    return `00000000-0000-4000-8000-${String((mockKeys += 1)).padStart(12, '0')}`;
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
const WS = '00000000-0000-4000-8000-00000000a001';
const W1 = '00000000-0000-4000-8000-000000007731';
const W2 = '00000000-0000-4000-8000-000000007732';
const W3 = '00000000-0000-4000-8000-000000007733';
const WS2 = '00000000-0000-4000-8000-00000000a002';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };
const URL = `${BASE}/worksites/${WS}/hse-events`;
/** docs/36 §5.8: who may be named hurt — under hse:report alone, the workers assigned. */
const TEAM_URL = `${BASE}/worksites/${WS}/hse-events/team`;
const TEAM = [
  { workerId: W1, name: 'Hedi Jaziri' },
  { workerId: W2, name: 'Sami Gharbi' },
];
const teamAsked = () => api.history.get.filter((request) => request.url?.endsWith('/hse-events/team'));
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
  api.onGet(TEAM_URL).reply(200, TEAM);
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
  jest.useRealTimers();
});

/** The app around the report's screen, or with that screen left. */
const app = (client: QueryClient, shown = true) => (
    <QueryClientProvider client={client}>
      <SessionProvider>
        <HseQueueProvider>
          <I18nProvider accountLocale="fr" known>
            {shown && <ReportScreen />}
          </I18nProvider>
        </HseQueueProvider>
      </SessionProvider>
    </QueryClientProvider>
);
async function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = await render(app(client));
  await screen.findByText('Envoyer la déclaration');
  return { ...view, client, /** The screen left, the app still there. */ leave: () => view.rerender(app(client, false)) };
}
const posted = () => api.history.post.filter((request) => request.url?.endsWith('/hse-events')).map((request) => JSON.parse(request.data as string) as Record<string, unknown>);
const describeIt = async (words: string) => fireEvent.changeText(screen.getByLabelText('Ce qui s’est passé'), words);

describe('a safety report from the « + » (docs/36 §4)', () => {
  it('a near miss: three fields — no victim, no severity asked or sent', async () => {
    // The clock held: the minute offered when the screen opens is the one looked for after the send.
    holdClock(new Date(`${siteDay()}T11:00:00Z`));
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

  it('the phone full: never « kept » — said to be in memory only', async () => {
    api.onPost(URL).networkError();
    const view = await open();
    await fireEvent.press(screen.getByText('Presqu’accident'));
    await describeIt('Une planche tombée.');
    const free = fillPhone();
    try {
      await fireEvent.press(screen.getByText('Envoyer la déclaration'));
      expect((await screen.findAllByText(/^Le téléphone n’a pas pu garder cette saisie/)).length).toBeGreaterThan(0);
      expect(screen.queryByText(/Déclaration enregistrée/)).toBeNull();
    } finally {
      free();
    }
    await view.unmount();
  });

  it('an accident: the victims picked from the day’s team, never typed, and how serious — said before it goes', async () => {
    const view = await open();
    await describeIt('Coupure à la main.');
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(await screen.findByText('Choisissez qui a été touché : de 1 à 10 personnes.')).toBeTruthy();
    await fireEvent.press(await screen.findByText('\u2068Sami Gharbi\u2069'));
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

  it('the team unreadable: an accident cannot be reported from here — a near miss can', async () => {
    api.onGet(TEAM_URL).reply(500, { statusCode: 500, message: 'x' });
    const view = await open();
    expect(await screen.findByText(/L’équipe du chantier n’a pas pu être lue/)).toBeTruthy();
    await describeIt('Chute de plain-pied.');
    await fireEvent.press(screen.getByText('Soins sur place'));
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(await screen.findByText('Choisissez qui a été touché : de 1 à 10 personnes.')).toBeTruthy();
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
    // The chip by its whole label: a day's number alone (« 6 ») also matches other chips and years (« 2026 »), some days.
    await fireEvent.press(screen.getByText(formatDay(dayOf(new Date(), 6), 'fr')));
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

  it('without timesheet:read: the team still read, by its own route under hse:report — the roll call never asked', async () => {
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
    expect(await screen.findByText('\u2068Sami Gharbi\u2069')).toBeTruthy();
    expect(teamAsked().map((request) => request.params as unknown)).toEqual([{ date: siteDay() }]);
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
    api.onGet(`${BASE}/worksites/${WS2}/hse-events/team`).reply(200, [{ workerId: W3, name: 'Nabil Trabelsi' }]);
    const view = await open();
    await fireEvent.press(screen.getByText('RN7 nord'));
    await fireEvent.press(await screen.findByText('\u2068Sami Gharbi\u2069'));
    await fireEvent.press(screen.getByText('Villa Gammarth'));
    expect(await screen.findByText('\u2068Nabil Trabelsi\u2069')).toBeTruthy();
    await describeIt('Chute dans la fouille.');
    await fireEvent.press(screen.getByText('Soins sur place'));
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(await screen.findByText('Choisissez qui a été touché : de 1 à 10 personnes.')).toBeTruthy();
    expect(posted()).toEqual([]);
    await fireEvent.press(screen.getByText('\u2068Nabil Trabelsi\u2069'));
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
    await fireEvent.press(await screen.findByText('\u2068Sami Gharbi\u2069'));
    await fireEvent.press(screen.getByText('RN7 nord'));
    await fireEvent.press(screen.getByText(formatDay(siteDay(), 'fr')));
    await describeIt('Chute dans la fouille.');
    await fireEvent.press(screen.getByText('Soins sur place'));
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ victims: [W2] });
    await view.unmount();
  });

  it('hse:report taken away, the screen open: the names leave the memory', async () => {
    const view = await open();
    await fireEvent.press(screen.getByText('Accident'));
    await screen.findByText(/Hedi Jaziri/);
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.WORKSITE_READ, Permission.TIMESHEET_READ]));
    await act(async () => void (await view.client.invalidateQueries({ queryKey: MY_ACCESS_KEY })));
    await waitFor(() => expect(screen.queryByText(/Hedi Jaziri/)).toBeNull());
    expect(JSON.stringify(view.client.getQueryCache().getAll().map((query) => query.state.data ?? null))).not.toContain('Hedi');
    await view.unmount();
  });

  it('the team refused: no name left, the rights read again', async () => {
    const view = await open();
    await fireEvent.press(screen.getByText('Accident'));
    await screen.findByText(/Hedi Jaziri/);
    api.onGet(TEAM_URL).reply(403, {});
    const rights = () => api.history.get.filter((request) => request.url?.endsWith('/me/access')).length;
    const before = rights();
    await act(async () => void (await view.client.invalidateQueries({ queryKey: ['hse'] })));
    await waitFor(() => expect(screen.queryByText(/Hedi Jaziri/)).toBeNull());
    await waitFor(() => expect(rights()).toBe(before + 1));
    await view.unmount();
  });

  it('another day chosen: the team asked with today still — the date only bounds (#680) — the hurt chosen again', async () => {
    const view = await open();
    await fireEvent.press(await screen.findByText('\u2068Sami Gharbi\u2069'));
    await fireEvent.press(screen.getByText(formatDay(yesterday, 'fr')));
    expect(await screen.findByText('\u2068Sami Gharbi\u2069')).toBeTruthy();
    expect(teamAsked().map((request) => (request.params as { date: string }).date)).toEqual(expect.arrayContaining([siteDay()]));
    expect(teamAsked().every((request) => (request.params as { date: string }).date === siteDay())).toBe(true);
    await describeIt('Chute dans la fouille.');
    await fireEvent.press(screen.getByText('Soins sur place'));
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(await screen.findByText('Choisissez qui a été touché : de 1 à 10 personnes.')).toBeTruthy();
    expect(posted()).toEqual([]);
    await view.unmount();
  });

  it('opening the screen writes nothing of the team on the phone; offline, the day the roll call kept is read, not written', async () => {
    const view = await open();
    expect(await screen.findByText('\u2068Sami Gharbi\u2069')).toBeTruthy();
    const raw = JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));
    expect(raw).not.toMatch(/Sami|Hedi|attendance|hse-events/);
    await view.unmount();

    await keepDay(ME.id, day);
    const dayKeys = async () => (await AsyncStorage.getAllKeys()).filter((key) => key.includes('attendance'));
    const before = await AsyncStorage.multiGet(await dayKeys());
    api.onGet(TEAM_URL).networkError();
    const offline = await open();
    expect(await screen.findByText('\u2068Hedi Jaziri\u2069')).toBeTruthy();
    // The kept day read as it was — not written again, nothing added.
    expect(await AsyncStorage.multiGet(await dayKeys())).toEqual(before);
    expect(api.history.get.filter((request) => request.url?.includes('/attendance/'))).toEqual([]);
    await offline.unmount();
  });

  it('two of the same name: told apart by their trade — as the API says, or from the kept roll call without network', async () => {
    api.onGet(TEAM_URL).reply(200, [{ workerId: W1, name: 'Ali', qualification: 'Maçon' }, { workerId: W2, name: 'Ali', alike: true, rate: 1 }]);
    const view = await open();
    expect(await screen.findByText(/Ali.* · .*Maçon/)).toBeTruthy();
    expect(screen.getByText(/Ali.*\(même nom\)/)).toBeTruthy();
    expect(screen.getByText(/rien ne les distingue ici/)).toBeTruthy();
    await view.unmount();

    await keepDay(ME.id, { ...day, entries: [{ ...member(W1, 'Ali'), qualification: 'Soudeur' }, { ...member(W2, 'Ali'), qualification: 'Grutier' }] });
    api.onGet(TEAM_URL).networkError();
    const offline = await open();
    expect(await screen.findByText(/Ali.* · .*Soudeur/)).toBeTruthy();
    expect(screen.getByText(/Ali.* · .*Grutier/)).toBeTruthy();
    expect(screen.queryByText(/rien ne les distingue ici/)).toBeNull();
    await offline.unmount();
  });

  it('offline without timesheet:read: the kept roll call not read — no names, said so; a near miss still goes', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.WORKSITE_READ, Permission.HSE_REPORT]));
    await keepDay(ME.id, day);
    api.onGet(TEAM_URL).networkError();
    const view = await open();
    expect(await screen.findByText('Hors réseau, sans pointage de ce jour gardé sur le téléphone : un accident ne peut pas être déclaré d’ici. Un presqu’accident, si.')).toBeTruthy();
    expect(screen.queryByText('\u2068Hedi Jaziri\u2069')).toBeNull();
    await view.unmount();
  });

  it('offline, no roll call kept for the day: said so, not « unreadable »', async () => {
    api.onGet(TEAM_URL).networkError();
    const view = await open();
    expect(await screen.findByText(/^Hors réseau, sans pointage de ce jour/)).toBeTruthy();
    await view.unmount();
  });

  it('offline with the rights read from the phone, timesheet:read gone: the kept roll call not read', async () => {
    // No fresh grant, so no purge: the day kept earlier is still there — the screen must not read it.
    api.onGet(`${BASE}/me/access`).networkError();
    await keep(ME.id, 'access', { accesses: [{ permissions: [Permission.WORKSITE_READ, Permission.HSE_REPORT], allWorksites: false, worksiteIds: [WS] }] });
    await keepDay(ME.id, day);
    api.onGet(TEAM_URL).networkError();
    const view = await open();
    expect(await screen.findByText(/^Hors réseau, sans pointage de ce jour/)).toBeTruthy();
    expect(screen.queryByText('\u2068Hedi Jaziri\u2069')).toBeNull();
    await view.unmount();
  });

  describe('asked only when it may be', () => {
    function Probe({ date, allowed }: { date: string; allowed: boolean }) {
      const team = useReportTeam(ME.id, WS, date, allowed);
      return <Text>{team.data ? `${team.data.length} names` : 'none'}</Text>;
    }
    const probe = (date: string, allowed: boolean) =>
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <SessionProvider>
            <Probe date={date} allowed={allowed} />
          </SessionProvider>
        </QueryClientProvider>,
      );

    it('with hse:report, a day a report may name: asked', async () => {
      const view = await probe(siteDay(), true);
      expect(await screen.findByText('2 names')).toBeTruthy();
      await view.unmount();
    });

    it('without hse:report: never asked', async () => {
      const view = await probe(siteDay(), false);
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(teamAsked()).toEqual([]);
      await view.unmount();
    });
  });

  it('an Arabic name on a French screen: isolated on its chip — read and said as one piece', async () => {
    api.onGet(TEAM_URL).reply(200, [{ workerId: W1, name: 'هادي الجزيري' }]);
    const view = await open();
    expect(await screen.findByText('\u2068هادي الجزيري\u2069')).toBeTruthy();
    expect(screen.getByLabelText('\u2068هادي الجزيري\u2069')).toBeTruthy();
    expect(screen.queryByText('هادي الجزيري')).toBeNull();
    await view.unmount();
  });

  it('the answer holds more than a name: nothing else goes further than the reading', async () => {
    api.onGet(TEAM_URL).reply(200, [{ workerId: W1, name: 'Hedi Jaziri', phone: '+21698000000', hourlyRate: 4321 }]);
    expect(await fetchReportTeam(WS, siteDay())).toEqual([{ workerId: W1, name: 'Hedi Jaziri' }]);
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

describe('the photos of a report, from the screen (HSE-3)', () => {
  const FILES = `${BASE}/worksites/${WS}/files`;
  const PHOTO_ID = '00000000-0000-4000-8000-00000000f001';
  /** One more photo taken: the camera writes its original, the button is pressed, the count says so. */
  const take = async (n: number) => {
    const uri = `file:///camera/${n}.jpg`;
    files.set(uri, { modificationTime: Date.now() });
    picked.photos = [{ uri, name: `${n}.jpg` }];
    await fireEvent.press(screen.getByText('Prendre une photo'));
    await screen.findByText(new RegExp(`^Photos? : ${n} sur ${HSE_LIMITS.photosMax}$`));
  };

  it('taken, made ready — the camera’s original gone — and sent with the report; none left on the phone', async () => {
    api.onPost(FILES).reply(201, { id: PHOTO_ID });
    const view = await open();
    await fireEvent.press(screen.getByText('Presqu’accident'));
    await describeIt('Une planche tombée.');
    await take(1);
    expect(files.has('file:///camera/1.jpg')).toBe(false);
    expect(screen.getByLabelText('Photo 1')).toBeTruthy();
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    await waitFor(() => expect(posted()).toEqual([expect.objectContaining({ kind: 'near_miss', photoIds: [PHOTO_ID] })]));
    await waitFor(() => expect([...files.keys()]).toEqual([]));
    // The next report starts with none.
    expect(screen.getByText(`Photo : 0 sur ${HSE_LIMITS.photosMax}`)).toBeTruthy();
    await view.unmount();
  });

  it('six at most, one taken off by hand; leaving without sending deletes the rest', async () => {
    const view = await open();
    for (let n = 1; n <= HSE_LIMITS.photosMax; n += 1) {
      await take(n);
    }
    expect(screen.queryByText('Prendre une photo')).toBeNull();
    await fireEvent.press(screen.getAllByText('Retirer')[0]!);
    expect(files.has('file:///camera/1.jpg.jpeg')).toBe(false);
    expect(screen.getByText('Prendre une photo')).toBeTruthy();
    expect(files.size).toBe(HSE_LIMITS.photosMax - 1);
    await view.unmount();
    expect([...files.keys()]).toEqual([]);
  });

  it('one that cannot be made ready: said, its original deleted, nothing added', async () => {
    const view = await open();
    manipulator.manipulateAsync.mockRejectedValueOnce(new Error('unreadable'));
    files.set('file:///camera/1.jpg', { modificationTime: Date.now() });
    picked.photos = [{ uri: 'file:///camera/1.jpg', name: '1.jpg' }];
    await fireEvent.press(screen.getByText('Prendre une photo'));
    expect(await screen.findByText(fr.journal.photoFailed)).toBeTruthy();
    expect([...files.keys()]).toEqual([]);
    expect(screen.getByText(`Photo : 0 sur ${HSE_LIMITS.photosMax}`)).toBeTruthy();
    await view.unmount();
  });

  it('the screen left while one is made ready: the copy goes too', async () => {
    const view = await open();
    let finish = () => {};
    manipulator.manipulateAsync.mockImplementationOnce(
      (uri: string) =>
        new Promise((resolve) => {
          finish = () => {
            files.set(`${uri}.jpeg`, { modificationTime: Date.now() });
            resolve({ uri: `${uri}.jpeg`, width: 0, height: 0 });
          };
        }),
    );
    files.set('file:///camera/1.jpg', { modificationTime: Date.now() });
    picked.photos = [{ uri: 'file:///camera/1.jpg', name: '1.jpg' }];
    await fireEvent.press(screen.getByText('Prendre une photo'));
    await waitFor(() => expect(manipulator.manipulateAsync).toHaveBeenCalledTimes(1));
    await view.unmount();
    finish();
    await waitFor(() => expect([...files.keys()]).toEqual([]));
  });

  /** A step held until the test lets it go. */
  const gate = () => {
    let open = () => {};
    const passed = new Promise<void>((resolve) => {
      open = resolve;
    });
    return { passed, open: () => open() };
  };
  const ready = async (count: number) => {
    const view = await open();
    await fireEvent.press(screen.getByText('Presqu’accident'));
    await describeIt('Une planche tombée.');
    for (let n = 1; n <= count; n += 1) {
      await take(n);
    }
    return view;
  };
  const move = File.prototype.move;
  afterEach(() => {
    File.prototype.move = move;
  });

  it('the screen left right after « Envoyer », its photos still being moved: the report is kept, every photo with it', async () => {
    goOffline();
    const held = gate();
    File.prototype.move = async function (this: File, target: File) {
      await held.passed;
      return move.call(this, target);
    };
    const view = await ready(2);
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    await view.leave();
    expect(screen.queryByText('Envoyer la déclaration')).toBeNull();
    held.open();
    // Read once, when all is moved: reading the queue tidies the photos no report names yet.
    await waitFor(() => expect([...files.keys()].filter((name) => name.includes('/hse-'))).toHaveLength(2));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    const kept = (await readQueue(ME.id)).queue[0] as QueuedReport;
    expect(kept.photos).toHaveLength(2);
    expect(kept.photoLost).toBeUndefined();
    expect(kept.photos!.every((photo) => hasPhoto(ME.id, photo.id, 'hse'))).toBe(true);
    await view.unmount();
  });

  it('« Envoyer » pressed twice while it is being kept: one report', async () => {
    goOffline();
    const held = gate();
    File.prototype.move = async function (this: File, target: File) {
      await held.passed;
      return move.call(this, target);
    };
    const view = await ready(1);
    // Both presses in the same frame: the button is not drawn disabled yet.
    const press = screen.getByText('Envoyer la déclaration');
    await act(async () => {
      void fireEvent.press(press);
      void fireEvent.press(press);
    });
    held.open();
    await screen.findByText(fr.hse.form.queued);
    expect((await readQueue(ME.id)).queue).toHaveLength(1);
    await view.unmount();
  });

  it('a report that could not be queued: said, what was typed still there, and not twice once tried again', async () => {
    goOffline();
    const view = await ready(1);
    mockKeys = Number.NaN;
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(await screen.findByText(fr.hse.form.notKept)).toBeTruthy();
    expect(screen.getByDisplayValue('Une planche tombée.')).toBeTruthy();
    expect([...files.keys()]).toEqual([]);
    mockKeys = 0;
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    await screen.findByText(fr.hse.form.queued);
    expect((await readQueue(ME.id)).queue).toHaveLength(1);
    await view.unmount();
  });

  it('while one is made ready: no other taken, no report sent without it', async () => {
    const held = gate();
    const view = await ready(0);
    manipulator.manipulateAsync.mockImplementation(async (uri: string) => {
      await held.passed;
      files.set(`${uri}.jpeg`, { modificationTime: Date.now() });
      return { uri: `${uri}.jpeg`, width: 0, height: 0 };
    });
    files.set('file:///camera/1.jpg', { modificationTime: Date.now() });
    picked.photos = [{ uri: 'file:///camera/1.jpg', name: '1.jpg' }];
    const again = screen.getByText('Prendre une photo');
    await act(async () => {
      void fireEvent.press(again);
      void fireEvent.press(again);
    });
    await waitFor(() => expect(manipulator.manipulateAsync).toHaveBeenCalled());
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(posted()).toEqual([]);
    expect(manipulator.manipulateAsync).toHaveBeenCalledTimes(1);
    held.open();
    await screen.findByText(`Photo : 1 sur ${HSE_LIMITS.photosMax}`);
    expect([...files.keys()]).toEqual(['file:///camera/1.jpg.jpeg']);
    await view.unmount();
  });

  it('the company’s space full: the cause said; tried again, or sent without', async () => {
    api.onPost(FILES).reply(409, { statusCode: 409, message: 'x', errors: [{ field: 'file', code: 'form.errors.storageQuotaExceeded', message: 'x' }] });
    const view = await ready(2);
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(await screen.findByText(fr.hse.refused.space)).toBeTruthy();
    const uploads = () => api.history.post.filter((request) => request.url?.endsWith('/files')).length;
    expect(uploads()).toBe(1);
    await fireEvent.press(screen.getByText('Réessayer'));
    await waitFor(() => expect(uploads()).toBe(2));
    await fireEvent.press(await screen.findByText('Envoyer sans ces 2 photos'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).not.toHaveProperty('photoIds');
    await view.unmount();
  });

  it('a photo lost before it left: said on the report, sent without it when the person says so', async () => {
    goOffline();
    api.onPost(FILES).reply(201, { id: PHOTO_ID });
    const view = await ready(2);
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    await screen.findByText(fr.hse.form.waiting);
    files.delete([...files.keys()][0]!);
    await act(async () => goOnline());
    expect(await screen.findByText(fr.hse.form.photoLost)).toBeTruthy();
    expect(screen.getByText(fr.hse.form.discard)).toBeTruthy();
    expect(posted()).toEqual([]);
    await fireEvent.press(screen.getByText(fr.hse.form.sendWithoutLost));
    // The one still here goes with it.
    await waitFor(() => expect(posted()).toEqual([expect.objectContaining({ photoIds: [PHOTO_ID] })]));
    await view.unmount();
  });
});
