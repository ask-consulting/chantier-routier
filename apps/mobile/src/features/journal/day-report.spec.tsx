import AsyncStorage from '@react-native-async-storage/async-storage';
import { JOURNAL_TEXT_MAX, JournalEntryKind, JournalWeather, Permission, type IJournalDay, type IJournalEntry } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { AppState, Share, Text } from 'react-native';
import DayReportRoute from '@/app/day-report';
import { SessionProvider, useSession } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { holdAccount } from '@/shared/offline/device-store';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks, router, searchParams, setFocused } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { JournalDay } from './ui/journal-day';

let mockReady = true;
jest.mock('./report-ready', () => ({
  get DAY_REPORT_READY() {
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
const SITE = '00000000-0000-4000-8000-0000000007a7';
const entry = (more: Partial<IJournalEntry>): IJournalEntry => ({
  id: 'e1',
  date: '2026-12-05',
  kind: JournalEntryKind.WORK_DONE,
  text: 'Couche de base, 120 m.',
  taskId: null,
  taskLabel: null,
  taskDropped: false,
  photos: [],
  correctsEntryId: null,
  authorId: 'u2',
  authorLabel: 'Karim T.',
  notedAt: '2026-12-05T08:10:00.000Z',
  clockAdjusted: false,
  receivedAt: '2026-12-05T08:10:05.000Z',
  late: false,
  withdrawnAt: null,
  withdrawnByLabel: null,
  withdrawnReason: null,
  ...more,
});
const DAY: IJournalDay = {
  worksiteId: SITE,
  date: '2026-12-05',
  version: 1,
  weather: JournalWeather.RAIN,
  badWeatherDay: false,
  badWeatherReason: null,
  facts: { present: 12, absent: 2, notRecorded: 1, attendanceValidated: true, equipment: 3, deliveries: [] },
  entries: [entry({}), entry({ id: 'e2', kind: JournalEntryKind.INCIDENT, text: 'Canalisation touchée.' })],
  closedAt: null,
  closedByLabel: null,
};
const START = 'RN7 nord\nsamedi 5 décembre 2026\n\nMétéo : Pluie\nPrésents : 12\nEngins sur le chantier : 3';
const WITH_NOTE = `${START}\n\nTravaux réalisés :\n- Couche de base, 120 m.`;
const ALL = [Permission.WORKSITE_READ, Permission.JOURNAL_READ, Permission.JOURNAL_WRITE];
const grant = (permissions: Permission[]) => ({ accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: [SITE] }] });

let api: MockAdapter;
let renewals: MockAdapter;
let share: jest.SpyInstance;
let queries: QueryClient;
let view: Awaited<ReturnType<typeof render>> | undefined;
beforeEach(async () => {
  resetMocks();
  mockReady = true;
  await AsyncStorage.clear();
  goOnline();
  share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  renewals.onPost(`${BASE}/auth/logout/session`).reply(204);
  api.onGet(`${BASE}/auth/me`).reply(200, { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null });
  api.onGet(`${BASE}/me/access`).reply(200, grant(ALL));
  api.onGet(`${BASE}/my-worksites/${SITE}`).reply(200, { id: SITE, code: 'RN7', name: 'RN7 nord', client: null, plannedStartDate: null, plannedEndDate: null, health: 'ok', progress: 0, plannedProgress: 0, delayDays: 0, phases: [], nextSteps: [], memberCount: 3 });
  api.onGet(`${BASE}/worksites/${SITE}/journal/2026-12-05`).reply(200, DAY);
  searchParams.worksiteId = SITE;
  searchParams.date = '2026-12-05';
});
afterEach(async () => {
  await view?.unmount();
  view = undefined;
  queries.clear();
  share.mockRestore();
  api.restore();
  renewals.restore();
});

function SignOut() {
  const { signOut } = useSession();
  return <Text onPress={() => void signOut()}>sortir</Text>;
}
async function open(children = <DayReportRoute />, locale: string | null = null) {
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  view = await render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          <SignOut />
          {children}
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const field = () => screen.getByLabelText('Texte du rapport');
const text = () => field().props.value as string;
const rights = () => api.history.get.filter((call) => call.url === '/me/access').length;

describe('the day’s report, shared from the phone (docs/38)', () => {
  it('starts with the figures alone, no note ticked; shares what is read, only once pressed', async () => {
    await open();
    expect((await screen.findByLabelText('Texte du rapport')).props.value).toBe(START);
    expect(screen.queryByText('Canalisation touchée.')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Couche de base, 120 m.'));
    expect(text()).toBe(WITH_NOTE);
    expect(screen.getByText('Relisez : ce texte sort de l’entreprise. Pas de nom d’ouvrier, pas de montant, pas d’accident.')).toBeTruthy();
    expect(share).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Partager'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share).toHaveBeenCalledWith({ message: WITH_NOTE });
    // Nothing says it went: the app cannot know.
    expect(screen.queryByText(/envoyé|partagé/i)).toBeNull();
  });

  it('keeps nothing of it on the phone', async () => {
    await open();
    await fireEvent.press(await screen.findByLabelText('Couche de base, 120 m.'));
    await fireEvent.changeText(field(), 'MON TEXTE A MOI');
    await fireEvent.press(screen.getByText('Partager'));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ message: 'MON TEXTE A MOI' }));
    const onPhone = JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys())) + JSON.stringify([...mockStore]);
    expect(onPhone).not.toMatch(/MON TEXTE|Couche de base/);
  });

  it('asks the keyboard not to suggest nor learn, as far as it can', async () => {
    await open();
    await screen.findByLabelText('Texte du rapport');
    expect(field().props).toMatchObject({ autoComplete: 'off', autoCorrect: false, spellCheck: false, importantForAutofill: 'no' });
  });

  it('never writes over the person’s own words without asking', async () => {
    await open();
    await screen.findByLabelText('Texte du rapport');
    await fireEvent.changeText(field(), 'Mes mots');
    await fireEvent.press(screen.getByLabelText('Couche de base, 120 m.'));
    expect(text()).toBe('Mes mots');
    await fireEvent.press(screen.getByText('Garder mon texte'));
    expect(text()).toBe('Mes mots');
    expect(screen.queryByText('Garder mon texte')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Couche de base, 120 m.'));
    await fireEvent.press(screen.getByText('Refaire le texte'));
    expect(text()).toBe(WITH_NOTE);
  });

  it('is made in the language chosen', async () => {
    await open();
    await screen.findByLabelText('Texte du rapport');
    await fireEvent.press(screen.getByText('Tounsi'));
    expect(text()).toContain('الحاضرين: 12');
    expect(text()).not.toContain('Présents');
  });

  it('a roll call not validated: the number is left out, and the person is told — not the text', async () => {
    api.onGet(`${BASE}/worksites/${SITE}/journal/2026-12-05`).reply(200, { ...DAY, facts: { ...DAY.facts, attendanceValidated: false } });
    await open();
    expect(await screen.findByText(/Le nombre de présents n’est pas dans le rapport/)).toBeTruthy();
    expect(text()).not.toMatch(/Présents|pointage/i);
  });

  it.each([
    ['journal:write', ALL.filter((one) => one !== Permission.JOURNAL_WRITE)],
    ['journal:read', ALL.filter((one) => one !== Permission.JOURNAL_READ)],
  ])('%s taken away meanwhile: read again when « Partager » is pressed, nothing is shared and the text goes', async (_what, left) => {
    await open();
    await screen.findByLabelText('Texte du rapport');
    const before = rights();
    api.onGet(`${BASE}/me/access`).reply(200, grant(left));
    await fireEvent.press(screen.getByText('Partager'));
    expect(await screen.findByText('Vous ne pouvez pas préparer de rapport sur ce chantier.')).toBeTruthy();
    expect(rights()).toBe(before + 1);
    expect(share).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Texte du rapport')).toBeNull();
  });

  it('the rights not read again — no answer, though the phone keeps some: not shared, said, the text still there', async () => {
    await open();
    await screen.findByLabelText('Texte du rapport');
    api.onGet(`${BASE}/me/access`).networkError();
    await fireEvent.press(screen.getByText('Partager'));
    expect(await screen.findByText(/Le partage ne s’est pas ouvert/)).toBeTruthy();
    expect(share).not.toHaveBeenCalled();
    expect(text()).toBe(START);
  });

  it('left while the rights are read: no sheet opens', async () => {
    await open();
    await screen.findByLabelText('Texte du rapport');
    let answer: () => void = () => undefined;
    api.onGet(`${BASE}/me/access`).reply(() => new Promise((resolve) => (answer = () => resolve([200, grant(ALL)]))));
    const before = rights();
    await fireEvent.press(screen.getByText('Partager'));
    await waitFor(() => expect(rights()).toBe(before + 1));
    await view!.unmount();
    await act(async () => answer());
    expect(share).not.toHaveBeenCalled();
  });

  it('another account held by the time the rights answer: theirs open no sheet', async () => {
    await open();
    await screen.findByLabelText('Texte du rapport');
    let answer: () => void = () => undefined;
    api.onGet(`${BASE}/me/access`).reply(() => new Promise((resolve) => (answer = () => resolve([200, grant(ALL)]))));
    const before = rights();
    await fireEvent.press(screen.getByText('Partager'));
    await waitFor(() => expect(rights()).toBe(before + 1));
    // As the session does first on a switch, before any screen is drawn again.
    holdAccount('u2');
    await act(async () => answer());
    expect(share).not.toHaveBeenCalled();
  });

  describe('while the rights and the page are read again', () => {
    const PAGE = `${BASE}/worksites/${SITE}/journal/2026-12-05`;
    /** The page's answer, held until the test gives it. */
    async function pressAndHold() {
      await open();
      await fireEvent.press(await screen.findByLabelText('Couche de base, 120 m.'));
      let answer: () => void = () => undefined;
      api.onGet(PAGE).reply(() => new Promise((resolve) => (answer = () => resolve([200, DAY]))));
      const before = api.history.get.filter((call) => call.url?.includes('/journal/')).length;
      await fireEvent.press(screen.getByText('Partager'));
      await waitFor(() => expect(api.history.get.filter((call) => call.url?.includes('/journal/'))).toHaveLength(before + 1));
      return () => act(async () => answer());
    }

    it('nothing changes under it: the field, the notes and the language are held, then given back', async () => {
      const answer = await pressAndHold();
      expect(field().props.editable).toBe(false);
      await fireEvent.press(screen.getByLabelText('Couche de base, 120 m.'));
      await fireEvent.press(screen.getByText('Tounsi'));
      expect(text()).toBe(WITH_NOTE);
      await answer();
      await waitFor(() => expect(share).toHaveBeenCalledWith({ message: WITH_NOTE }));
      await waitFor(() => expect(field().props.editable).toBe(true));
      await fireEvent.press(screen.getByLabelText('Couche de base, 120 m.'));
      expect(text()).toBe(START);
    });

    it('another screen opened over this one: no sheet there — and none by itself on coming back', async () => {
      const answer = await pressAndHold();
      await act(async () => setFocused(false));
      await answer();
      await act(async () => setFocused(true));
      expect(share).not.toHaveBeenCalled();
      api.onGet(PAGE).reply(200, DAY);
      await fireEvent.press(screen.getByText('Partager'));
      await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    });

    it('the app put behind another: no sheet', async () => {
      const answer = await pressAndHold();
      const phone = AppState as { currentState: unknown };
      const before = phone.currentState;
      phone.currentState = 'background';
      try {
        await answer();
        expect(share).not.toHaveBeenCalled();
      } finally {
        phone.currentState = before;
      }
    });

    it.each([
      ['as it was', DAY],
      ['changed', { ...DAY, facts: { ...DAY.facts, present: 11 } }],
    ])('another account held while the page is read, %s: the rights read last open nothing, nor say anything of it', async (_how, page) => {
      await open();
      await screen.findByLabelText('Texte du rapport');
      let answer: () => void = () => undefined;
      api.onGet(PAGE).reply(() => new Promise((resolve) => (answer = () => resolve([200, page]))));
      const before = api.history.get.length;
      await fireEvent.press(screen.getByText('Partager'));
      await waitFor(() => expect(api.history.get).toHaveLength(before + 1));
      // The page alone left: the rights wait for it.
      expect(api.history.get.at(-1)?.url).toContain('/journal/');
      holdAccount('u2');
      await act(async () => answer());
      await waitFor(() => expect(field().props.editable).toBe(true));
      expect(api.history.get.at(-1)?.url).toBe('/me/access');
      expect(share).not.toHaveBeenCalled();
      expect(screen.queryByText(/La page du jour a changé/)).toBeNull();
    });

    it('the right gone, the page refused with it: the screen closes, rather than say the sharing failed', async () => {
      await open();
      await screen.findByLabelText('Texte du rapport');
      api.onGet(PAGE).reply(403);
      api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.WORKSITE_READ]));
      await fireEvent.press(screen.getByText('Partager'));
      expect(await screen.findByText('Vous ne pouvez pas préparer de rapport sur ce chantier.')).toBeTruthy();
      expect(share).not.toHaveBeenCalled();
    });

    it('left before the page answers: no sheet', async () => {
      const answer = await pressAndHold();
      await view!.unmount();
      await answer();
      expect(share).not.toHaveBeenCalled();
    });

    it('the page not read again: not shared, said', async () => {
      await open();
      await screen.findByLabelText('Texte du rapport');
      api.onGet(PAGE).reply(500);
      await fireEvent.press(screen.getByText('Partager'));
      expect(await screen.findByText(/Le partage ne s’est pas ouvert/)).toBeTruthy();
      expect(share).not.toHaveBeenCalled();
    });

    it.each([
      ['the note ticked withdrawn', { entries: [entry({ withdrawnAt: '2026-12-05T10:00:00.000Z' })] }, START],
      ['the note ticked corrected', { entries: [entry({}), entry({ id: 'e9', text: 'Plutôt 110 m.', correctsEntryId: 'e1' })] }, START],
      ['a figure changed', { facts: { ...DAY.facts, present: 11 } }, WITH_NOTE.replace('12\n', '11\n')],
    ])('%s since: nothing opens, it is said, and the text is made again from the page as it is now', async (_what, more, again) => {
      await open();
      await fireEvent.press(await screen.findByLabelText('Couche de base, 120 m.'));
      api.onGet(PAGE).reply(200, { ...DAY, ...more });
      await fireEvent.press(screen.getByText('Partager'));
      expect(await screen.findByText(/La page du jour a changé depuis : rien n’a été partagé/)).toBeTruthy();
      expect(share).not.toHaveBeenCalled();
      expect(text()).toBe(WITH_NOTE);
      await fireEvent.press(screen.getByText('Refaire le texte'));
      expect(text()).toBe(again);
      await fireEvent.press(screen.getByText('Partager'));
      await waitFor(() => expect(share).toHaveBeenCalledWith({ message: again }));
    });

    it('the person’s own words: told they will be lost before the text is made again', async () => {
      await open();
      await fireEvent.changeText(await screen.findByLabelText('Texte du rapport'), 'Mes mots');
      api.onGet(PAGE).reply(200, { ...DAY, facts: { ...DAY.facts, equipment: 4 } });
      await fireEvent.press(screen.getByText('Partager'));
      expect(await screen.findByText(/vos changements seront perdus/)).toBeTruthy();
      expect(text()).toBe('Mes mots');
    });

    it('a note not ticked, or one more on the page, changes nothing: shared', async () => {
      await open();
      await screen.findByLabelText('Texte du rapport');
      api.onGet(PAGE).reply(200, { ...DAY, entries: [entry({ withdrawnAt: '2026-12-05T10:00:00.000Z' }), entry({ id: 'e8', text: 'Fossé' })] });
      await fireEvent.press(screen.getByText('Partager'));
      await waitFor(() => expect(share).toHaveBeenCalledWith({ message: START }));
    });
  });

  it('holds two notes of the longest, and shares them whole: the field cuts nothing', async () => {
    const long = (letter: string) => letter.repeat(JOURNAL_TEXT_MAX);
    api.onGet(`${BASE}/worksites/${SITE}/journal/2026-12-05`).reply(200, { ...DAY, entries: ['a', 'b', 'c'].map((letter) => entry({ id: letter, text: long(letter) })) });
    await open();
    for (const letter of ['a', 'b', 'c']) {
      await fireEvent.press(await screen.findByLabelText(long(letter)));
    }
    expect(field().props.maxLength).toBeUndefined();
    const read = text();
    expect(read).toContain(long('c'));
    await fireEvent.press(screen.getByText('Partager'));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ message: read }));
  });

  it('the session over: the text goes with it', async () => {
    await open();
    await fireEvent.changeText(await screen.findByLabelText('Texte du rapport'), 'Mes mots');
    await fireEvent.press(screen.getByText('sortir'));
    await waitFor(() => expect(screen.queryByLabelText('Texte du rapport')).toBeNull());
  });

  it('who only reads the journal prepares none, and its page is not even asked', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.WORKSITE_READ, Permission.JOURNAL_READ]));
    await open();
    expect(await screen.findByText('Vous ne pouvez pas préparer de rapport sur ce chantier.')).toBeTruthy();
    expect(api.history.get.some((call) => call.url?.includes('/journal/'))).toBe(false);
  });

  it('offline: waits for the network to share', async () => {
    await open();
    await screen.findByLabelText('Texte du rapport');
    await act(async () => goOffline());
    expect(screen.getByText(/le partage attend le retour du réseau/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Partager'));
    expect(share).not.toHaveBeenCalled();
  });

  it('the day’s page not read: said, and read again', async () => {
    api.onGet(`${BASE}/worksites/${SITE}/journal/2026-12-05`).reply(500);
    await open();
    expect(await screen.findByText(/La page du jour n’a pas pu être lue/)).toBeTruthy();
    api.onGet(`${BASE}/worksites/${SITE}/journal/2026-12-05`).reply(200, DAY);
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByLabelText('Texte du rapport')).toBeTruthy();
  });

  it('closed: its address leads home, nothing asked', async () => {
    mockReady = false;
    await open();
    await act(async () => undefined);
    expect(screen.queryByLabelText('Texte du rapport')).toBeNull();
    expect(api.history.get.some((call) => call.url?.includes('/journal/'))).toBe(false);
  });
});

describe('its way in, on the day’s page', () => {
  const page = <JournalDay worksiteId={SITE} date="2026-12-05" onDay={jest.fn()} />;

  it('for who writes the journal there, online', async () => {
    await open(page);
    await fireEvent.press(await screen.findByText('Préparer un rapport'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/day-report', params: { worksiteId: SITE, date: '2026-12-05' } });
    await act(async () => goOffline());
    expect(screen.queryByText('Préparer un rapport')).toBeNull();
  });

  it.each([
    ['who only reads it', true, [Permission.WORKSITE_READ, Permission.JOURNAL_READ]],
    ['anyone while closed', false, ALL],
  ])('not for %s', async (_who, ready, permissions) => {
    mockReady = ready;
    api.onGet(`${BASE}/me/access`).reply(200, grant(permissions));
    await open(page);
    expect(await screen.findByText('Couche de base, 120 m.')).toBeTruthy();
    expect(screen.queryByText('Préparer un rapport')).toBeNull();
  });
});
