import AsyncStorage from '@react-native-async-storage/async-storage';
import { HSE_ERRORS, Permission, type IAttendanceDay, type IMyWorksite } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { siteDay } from '@/features/attendance/model/attendance';
import { keepDay } from '@/features/attendance/offline/storage';
import { MY_ACCESS_KEY } from '@/features/session/use-permission';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { pendingWrites, resumeWrites } from '@/shared/offline/outbox';
import { formatDay } from '@/features/journal/model/day';
import { dayOf } from '@/shared/lib/site-day';
import { resetMocks, searchParams } from '@/test/mocks';
import SafetyTalkRoute from '@/app/safety-talk';
import { goOffline, goOnline } from '@/test/network';
import { fillPhone } from '@/test/phone-full';
import { pressTwice } from '@/test/press-twice';
import { isQueued } from './offline/queue';
import { HseQueueProvider } from './offline/queue-provider';
import { TalkFromPlus, TalkScreen } from './ui/talk-screen';

// The route's redirect, seen as a text: the shared setup has no Redirect.
jest.mock('expo-router', () => {
  const { router, searchParams } = jest.requireActual<typeof import('@/test/mocks')>('@/test/mocks');
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { router, Link: 'Link', useLocalSearchParams: () => searchParams, Redirect: ({ href }: { href: string }) => <Text>{`redirect ${href}`}</Text> };
});
let mockReady = true;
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
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };
const TALKS = `${BASE}/worksites/${WS}/safety-talks`;
const DAY_URL = `${BASE}/worksites/${WS}/attendance/${siteDay()}`;
const member = (workerId: string, workerName: string, present: boolean | null) => ({ workerId, workerName, qualification: 'Manœuvre', present, hours: 8, taskId: null, tasks: [], corrections: [] });
/** Two present, one not marked yet. */
const day: IAttendanceDay = { worksiteId: WS, date: siteDay(), validatedAt: null, validatedBy: null, entries: [member(W1, 'Hedi Jaziri', true), member(W2, 'Sami Gharbi', true), member(W3, 'Nabil Trabelsi', null)] };
const access = (permissions: Permission[]) => ({ accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: [WS] }] });

let refuse: string | null = null;
let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  mockKeys = 0;
  mockReady = true;
  refuse = null;
  await AsyncStorage.clear();
  goOnline();
  resumeWrites();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  // timesheet:read: the team is the roll call's, read under it (GET …/attendance/:date).
  api.onGet(`${BASE}/me/access`).reply(200, access([Permission.WORKSITE_READ, Permission.HSE_REPORT, Permission.TIMESHEET_READ]));
  api.onGet(DAY_URL).reply(200, day);
  api.onPost(TALKS).reply(() => (refuse ? [400, { statusCode: 400, message: 'x', errors: [{ field: 'participants', code: refuse, message: 'x' }] }] : [201, { id: 't1' }]));
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

let client: QueryClient;
async function open() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = await render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <HseQueueProvider>
          <I18nProvider accountLocale="fr" known>
            <TalkScreen worksiteId={WS} />
          </I18nProvider>
        </HseQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  await screen.findByText('Enregistrer');
  return view;
}
const posted = () => api.history.post.filter((request) => request.url === TALKS || request.url?.endsWith('/safety-talks')).map((request) => JSON.parse(request.data as string) as Record<string, unknown>);
const rawStorage = async () => JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));

describe('the day’s safety talk (docs/36 §3)', () => {
  it('the present come ticked, one not marked is added; ids alone are sent, under one requestId', async () => {
    const view = await open();
    expect(await screen.findByText('Qui était là : 2 personnes')).toBeTruthy();
    await fireEvent.press(screen.getByText('Chaleur'));
    await fireEvent.press(screen.getByText('Nabil Trabelsi'));
    await fireEvent.press(screen.getByText('Enregistrer'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toEqual({ requestId: '00000000-0000-4000-8000-000000000001', date: siteDay(), topic: { code: 'heat' }, participants: [W1, W2, W3] });
    await view.unmount();
  });

  it('two of the same name, both present: ticked by who they are, their trade beside the name', async () => {
    api.onGet(DAY_URL).reply(200, { ...day, entries: [{ ...member(W1, 'Ali', true), qualification: 'Soudeur' }, { ...member(W2, 'ali', true), qualification: null }, member(W3, 'Nabil Trabelsi', null)] });
    const view = await open();
    expect(await screen.findByText('Qui était là : 2 personnes')).toBeTruthy();
    expect(screen.getByText(/Ali.* · .*Soudeur/)).toBeTruthy();
    expect(screen.getByText(/ali.*\(même nom\)/)).toBeTruthy();
    expect(screen.getByText('Nabil Trabelsi')).toBeTruthy();
    expect(screen.getByText(/rien ne les distingue ici/)).toBeTruthy();
    await view.unmount();
  });

  it('pressed twice in the same instant: one talk', async () => {
    const view = await open();
    await screen.findByText('Qui était là : 2 personnes');
    await fireEvent.press(screen.getByText('Chaleur'));
    await act(async () => goOffline());
    await pressTwice(screen.getByText('Enregistrer'));
    await waitFor(() => expect(pendingWrites()).toBeGreaterThan(0));
    expect(pendingWrites()).toBe(1);
    await view.unmount();
  });

  it('a present one unticked is left out; a topic of one’s own is sent as text', async () => {
    const view = await open();
    await fireEvent.press(await screen.findByText('Sami Gharbi'));
    await fireEvent.press(screen.getByText('Autre sujet'));
    await fireEvent.changeText(screen.getByLabelText('Le sujet, en quelques mots'), '  Vent fort  ');
    await fireEvent.press(screen.getByText('Enregistrer'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ topic: { text: 'Vent fort' }, participants: [W1] });
    await view.unmount();
  });

  it('no topic, or nobody ticked: said, nothing queued', async () => {
    const view = await open();
    await fireEvent.press(screen.getByText('Enregistrer'));
    expect(await screen.findByText('Choisissez un sujet, ou écrivez-le.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Levage'));
    await fireEvent.press(await screen.findByText('Hedi Jaziri'));
    await fireEvent.press(screen.getByText('Sami Gharbi'));
    await fireEvent.press(screen.getByText('Enregistrer'));
    expect(await screen.findByText('Cochez qui était là : de 1 à 200 personnes.')).toBeTruthy();
    expect(posted()).toEqual([]);
    await view.unmount();
  });

  it('offline: kept by id only — no name on the phone — and nothing written to the roll call', async () => {
    api.onPost(TALKS).networkError();
    const view = await open();
    await fireEvent.press(await screen.findByText('Ordre et propreté'));
    await fireEvent.press(screen.getByText('Enregistrer'));
    expect(await screen.findByText(/Causerie gardée/)).toBeTruthy();
    await waitFor(() => expect(posted().length).toBeGreaterThan(0));
    const raw = await rawStorage();
    expect(raw).toContain(W1);
    expect(raw).not.toMatch(/Hedi|Sami|Nabil|attendance/);
    await view.unmount();
  });

  it('the phone full: never « kept » — said to be in memory only', async () => {
    api.onPost(TALKS).networkError();
    const view = await open();
    await fireEvent.press(await screen.findByText('Ordre et propreté'));
    const free = fillPhone();
    try {
      await fireEvent.press(screen.getByText('Enregistrer'));
      expect((await screen.findAllByText(/^Le téléphone n’a pas pu garder cette saisie/)).length).toBeGreaterThan(0);
      expect(screen.queryByText(/Causerie gardée/)).toBeNull();
    } finally {
      free();
    }
    await view.unmount();
  });

  it('offline with the day the roll call kept: read, never written again', async () => {
    await keepDay(ME.id, day);
    const dayKeys = async () => (await AsyncStorage.getAllKeys()).filter((key) => key.includes('attendance'));
    const before = await AsyncStorage.multiGet(await dayKeys());
    api.onGet(DAY_URL).networkError();
    const view = await open();
    expect(await screen.findByText('Hedi Jaziri')).toBeTruthy();
    expect(await AsyncStorage.multiGet(await dayKeys())).toEqual(before);
    await view.unmount();
  });

  it('refused for good — a participant gone: kept on its row, never sent again, taken off on demand', async () => {
    refuse = HSE_ERRORS.participantNotOnWorksite;
    const view = await open();
    await fireEvent.press(await screen.findByText('Chaleur'));
    await fireEvent.press(screen.getByText('Enregistrer'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    await view.unmount();
    const again = await open();
    expect(await screen.findByText(/un participant n’est plus dans l’équipe/)).toBeTruthy();
    expect(posted()).toHaveLength(1);
    await fireEvent.press(screen.getByText('Retirer du téléphone'));
    await waitFor(() => expect(screen.queryByText(/un participant/)).toBeNull());
    await again.unmount();
  });

  it('refused for its day — too long without network: said as such', async () => {
    refuse = HSE_ERRORS.talkDateOutOfRange;
    const view = await open();
    await fireEvent.press(await screen.findByText('Chaleur'));
    await fireEvent.press(screen.getByText('Enregistrer'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    await view.unmount();
    const again = await open();
    expect(await screen.findByText('Refusée : la causerie date de plus de 7 jours, ou sa date est à venir. Donnez-la au conducteur.')).toBeTruthy();
    await again.unmount();
  });

  it('another day: its roll call, the ticks by hand start again', async () => {
    const yesterday = dayOf(new Date(), 1);
    api.onGet(`${BASE}/worksites/${WS}/attendance/${yesterday}`).reply(200, { ...day, date: yesterday });
    const view = await open();
    await fireEvent.press(await screen.findByText('Sami Gharbi'));
    expect(screen.getByText('Qui était là : 1 personne')).toBeTruthy();
    await fireEvent.press(screen.getByText(formatDay(yesterday, 'fr')));
    expect(await screen.findByText('Qui était là : 2 personnes')).toBeTruthy();
    await fireEvent.press(screen.getByText('Chaleur'));
    await fireEvent.press(screen.getByText('Enregistrer'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ date: yesterday, participants: [W1, W2] });
    await view.unmount();
  });

  it('the days offered: today and the seven before, as talkDateInRange takes them — never the eighth', async () => {
    const view = await open();
    await screen.findByText('Sami Gharbi');
    expect(screen.getByText(formatDay(dayOf(new Date(), 7), 'fr'))).toBeTruthy();
    expect(screen.queryByText(formatDay(dayOf(new Date(), 8), 'fr'))).toBeNull();
    await view.unmount();
  });

  it.each([
    ['timesheet:read', [Permission.HSE_REPORT]],
    ['hse:report', [Permission.TIMESHEET_READ]],
  ])('%s taken away, the screen open: the names leave it and the memory', async (_what, left) => {
    const view = await open();
    await screen.findByText('Hedi Jaziri');
    api.onGet(`${BASE}/me/access`).reply(200, access(left));
    await act(async () => void (await client.invalidateQueries({ queryKey: MY_ACCESS_KEY })));
    await waitFor(() => expect(screen.queryByText('Hedi Jaziri')).toBeNull());
    expect(JSON.stringify(client.getQueryCache().getAll().map((query) => query.state.data ?? null))).not.toContain('Hedi');
    await view.unmount();
  });

  it('without timesheet:read: the roll call never asked, and why said', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.WORKSITE_READ, Permission.HSE_REPORT]));
    const view = await open();
    expect(await screen.findByText('Qui était là vient du pointage du jour, que vous ne pouvez pas lire sur ce chantier : la causerie ne peut pas être enregistrée d’ici. Demandez le droit de lire le pointage.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.history.get.filter((request) => request.url?.includes('/attendance/'))).toEqual([]);
    await view.unmount();
  });

  it('the flag closed: the route sends home, no screen', async () => {
    searchParams.worksite = WS;
    mockReady = false;
    const view = await render(<SafetyTalkRoute />);
    expect(screen.getByText('redirect /')).toBeTruthy();
    expect(screen.queryByText('Enregistrer')).toBeNull();
    await view.unmount();
  });

  it('without hse:report: said, no team read', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.WORKSITE_READ, Permission.TIMESHEET_READ]));
    const view = await render(
      <QueryClientProvider client={new QueryClient()}>
        <SessionProvider>
          <HseQueueProvider>
            <I18nProvider accountLocale="fr" known>
              <TalkScreen worksiteId={WS} />
            </I18nProvider>
          </HseQueueProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Vous ne pouvez pas enregistrer de causerie sur ce chantier.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.history.get.filter((request) => request.url?.includes('/attendance/'))).toEqual([]);
    await view.unmount();
  });
});

describe('from the « + »: on a worksite chosen among those under hse:report', () => {
  const WS2 = '00000000-0000-4000-8000-00000000a002';
  const site = (id: string, name: string): IMyWorksite => ({ id, code: name, name, client: null, plannedStartDate: null, plannedEndDate: null, health: 'ok', progress: 0, plannedProgress: 0, delayDays: 0, phases: [], nextSteps: [], memberCount: 3 });
  async function plus() {
    return render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SessionProvider>
          <HseQueueProvider>
            <I18nProvider accountLocale="fr" known>
              <TalkFromPlus />
            </I18nProvider>
          </HseQueueProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
  }

  it('one worksite only under hse:report: straight on it — the other one not offered', async () => {
    api.onGet(`${BASE}/my-worksites`).reply(200, [site(WS, 'RN7 nord'), site(WS2, 'Villa Gammarth')]);
    const view = await plus();
    expect(await screen.findByText('Hedi Jaziri')).toBeTruthy();
    expect(screen.queryByText('Villa Gammarth')).toBeNull();
    await view.unmount();
  });

  it('several: chosen first, then the talk on it — nothing read before', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions: [Permission.HSE_REPORT, Permission.TIMESHEET_READ], allWorksites: false, worksiteIds: [WS, WS2] }] });
    api.onGet(`${BASE}/my-worksites`).reply(200, [site(WS, 'RN7 nord'), site(WS2, 'Villa Gammarth')]);
    const view = await plus();
    expect(await screen.findByText('Sur quel chantier ?')).toBeTruthy();
    expect(api.history.get.filter((request) => request.url?.includes('/attendance/'))).toEqual([]);
    await fireEvent.press(screen.getByText('RN7 nord'));
    expect(await screen.findByText('Hedi Jaziri')).toBeTruthy();
    await view.unmount();
  });

  it('none: said', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.WORKSITE_READ]));
    api.onGet(`${BASE}/my-worksites`).reply(200, [site(WS, 'RN7 nord')]);
    const view = await plus();
    expect(await screen.findByText('Aucun chantier où vous pouvez tenir une causerie.')).toBeTruthy();
    expect(screen.queryByText('RN7 nord')).toBeNull();
    await view.unmount();
  });
});

describe('a talk read back from the phone', () => {
  const talk = { key: '00000000-0000-4000-8000-000000000001', worksiteId: WS, talk: true, date: '2026-12-11', topic: { code: 'heat' }, participants: [W1], queuedAt: 1, attempts: 0, nextTryAt: 1 };
  it('as the app writes it: taken', () => expect(isQueued(talk)).toBe(true));
  it.each([
    ['a name beside the ids', { ...talk, names: ['Hedi'] }],
    ['a participant twice', { ...talk, participants: [W1, W1] }],
    ['nobody', { ...talk, participants: [] }],
    ['an unknown topic code', { ...talk, topic: { code: 'fire' } }],
    ['a topic with both', { ...talk, topic: { code: 'heat', text: 'x' } }],
    ['a participant that is a name', { ...talk, participants: ['Hedi Jaziri'] }],
    ['an unknown refusal', { ...talk, refused: 'whatever' }],
  ])('%s: left out, never sent', (_what, value) => expect(isQueued(value)).toBe(false));
});
