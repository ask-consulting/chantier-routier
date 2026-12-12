import AsyncStorage from '@react-native-async-storage/async-storage';
import { Permission, type ISafetyTalk } from '@chantia/shared';
import { QueryClient, QueryClientProvider, type DefaultOptions } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import HseTalksRoute from '@/app/hse-talks';
import { SessionProvider } from '@/features/session/session-provider';
import { MY_ACCESS_KEY } from '@/features/session/use-permission';
import { queryClient } from '@/shared/api/query-client';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks, searchParams } from '@/test/mocks';
import { goOnline } from '@/test/network';

let mockReady = true;
jest.mock('./hse-ready', () => ({
  get HSE_READY() {
    return mockReady;
  },
}));
jest.mock('expo-router', () => {
  const mocks = jest.requireActual<typeof import('@/test/mocks')>('@/test/mocks');
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { router: mocks.router, Link: 'Link', useLocalSearchParams: () => mocks.searchParams, Redirect: ({ href }: { href: string }) => <Text>{`redirect ${href}`}</Text> };
});
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const WS = '00000000-0000-4000-8000-00000000a001';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };
const URL = `${BASE}/worksites/${WS}/safety-talks`;
const access = (permissions: Permission[]) => ({ accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: [WS] }] });
const talk = (over: Partial<ISafetyTalk> = {}): ISafetyTalk => ({
  id: 't1',
  worksiteId: WS,
  date: '2026-12-10',
  topic: { code: 'heat' },
  participants: [{ workerId: 'w1', name: 'Hedi Jaziri' }, { workerId: 'w2', name: 'Sami Gharbi' }],
  participantCount: 2,
  notes: 'Pauses à l’ombre',
  ledByLabel: 'Karim Chef',
  createdAt: '2026-12-10T07:00:00.000Z',
  ...over,
});
const page = (items: ISafetyTalk[], nextCursor: string | null = null) => ({ items, nextCursor });

let api: MockAdapter;
let renewals: MockAdapter;
let queries: QueryClient;
let view: Awaited<ReturnType<typeof render>> | undefined;
beforeEach(async () => {
  resetMocks();
  mockReady = true;
  searchParams.worksite = WS;
  await AsyncStorage.clear();
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_READ]));
  api.onGet(URL).reply(200, page([talk()]));
});
afterEach(async () => {
  await view?.unmount();
  view = undefined;
  // Its timers would hold Jest.
  queries.clear();
  api.restore();
  renewals.restore();
});

async function open(locale: 'fr' | 'ar' = 'fr', options: DefaultOptions = { queries: { retry: false } }) {
  queries = new QueryClient({ defaultOptions: options });
  view = await render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          <HseTalksRoute />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const asked = () => api.history.get.filter((request) => request.url?.endsWith('/safety-talks'));

describe('the worksite’s safety talks, read (docs/36 §3)', () => {
  it('the day, the topic, how many; unfolded, who was there, the notes, who led it — names isolated', async () => {
    await open();
    await fireEvent.press(await screen.findByText('Chaleur'));
    expect(screen.getByText('2 personnes')).toBeTruthy();
    expect(screen.getByText('Qui était là : \u2068Hedi Jaziri\u2069, \u2068Sami Gharbi\u2069')).toBeTruthy();
    expect(screen.getByText('Remarques : \u2068Pauses à l’ombre\u2069')).toBeTruthy();
    expect(screen.getByText('Faite par \u2068Karim Chef\u2069')).toBeTruthy();
    expect(screen.queryByText('Vous voyez les causeries que vous avez faites vous-même.')).toBeNull();
  });

  it('in tounsi', async () => {
    await open('ar');
    await fireEvent.press(await screen.findByText('السخانة'));
    expect(screen.getByText('زوز')).toBeTruthy();
    expect(screen.getByText('عملو \u2068Karim Chef\u2069')).toBeTruthy();
  });

  it('its own topic, isolated; a code this phone does not know: another topic, never raw', async () => {
    api.onGet(URL).reply(200, page([talk({ topic: { text: 'Travail de nuit' } }), talk({ id: 't2', topic: { code: 'scaffolding' as never } })]));
    await open();
    expect(await screen.findByText('\u2068Travail de nuit\u2069')).toBeTruthy();
    expect(screen.getByText('Autre sujet')).toBeTruthy();
    expect(screen.queryByText(/scaffolding/)).toBeNull();
  });

  it('under hse:report alone: one’s own, said so; names withheld are « réservé », beside their count', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_REPORT]));
    api.onGet(URL).reply(200, page([talk({ participants: null })]));
    await open();
    expect(await screen.findByText('Vous voyez les causeries que vous avez faites vous-même.')).toBeTruthy();
    await fireEvent.press(await screen.findByText('Chaleur'));
    expect(screen.getByText('2 personnes')).toBeTruthy();
    expect(screen.getByText('Qui était là : réservé')).toBeTruthy();
  });

  it('emptied at the end of its keeping: said, never « nobody »', async () => {
    const emptied = { participants: [], participantCount: 0, notes: null, ledByLabel: null };
    api.onGet(URL).reply(200, page([talk({ ...emptied, topic: null }), talk({ ...emptied, id: 't2', date: '2026-12-09' })]));
    await open();
    for (const day of ['10 déc. 2026', '9 déc. 2026']) {
      await fireEvent.press(await screen.findByText(day));
      expect(screen.getByText('Le détail a été retiré à la fin de la durée de conservation.')).toBeTruthy();
    }
    expect(screen.queryByText(/personne|Qui était là/)).toBeNull();
  });

  it('page after page: the cursor sent as it came; one that fails is said, what was read stays', async () => {
    let fails = true;
    api.onGet(URL).reply(({ params }) =>
      (params as { cursor?: string }).cursor === undefined ? [200, page([talk()], 'abc')] : fails ? [500, {}] : [200, page([talk({ id: 't2', topic: { code: 'lifting' } })])],
    );
    await open();
    await fireEvent.press(await screen.findByText('Voir plus'));
    expect(await screen.findByText('La suite n’a pas pu être lue.')).toBeTruthy();
    expect(screen.getByText('Chaleur')).toBeTruthy();
    fails = false;
    await fireEvent.press(screen.getByText('Voir plus'));
    expect(await screen.findByText('Levage')).toBeTruthy();
    expect(screen.getByText('Chaleur')).toBeTruthy();
    expect(screen.queryByText('Voir plus')).toBeNull();
    expect(screen.queryByText('La suite n’a pas pu être lue.')).toBeNull();
    expect(asked().map((request) => (request.params as { cursor?: string }).cursor)).toEqual([undefined, 'abc', 'abc']);
  });

  it('none yet; and a reading that failed, with a way to try again', async () => {
    api.onGet(URL).reply(500);
    await open();
    expect(await screen.findByText('Les causeries n’ont pas pu être lues. Elles se lisent en ligne seulement.')).toBeTruthy();
    api.onGet(URL).reply(200, page([]));
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText('Aucune causerie sur ce chantier.')).toBeTruthy();
  });

  it('never written to the phone', async () => {
    await open();
    await screen.findByText('Chaleur');
    expect(JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()))).not.toMatch(/heat|Hedi|Pauses|Karim/);
  });

  it('with neither right: said, nothing asked', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.WORKSITE_READ, Permission.TIMESHEET_READ]));
    await open();
    expect(await screen.findByText('Vous ne pouvez pas lire les causeries de ce chantier.')).toBeTruthy();
    expect(asked()).toEqual([]);
  });

  it.each([
    ['closed', () => (mockReady = false)],
    ['a link with something else for a worksite', () => (searchParams.worksite = '../me')],
  ])('%s: home, nothing asked', async (_what, prepare) => {
    prepare();
    await open();
    expect(await screen.findByText('redirect /')).toBeTruthy();
    await waitFor(() => expect(api.history.get.length).toBeGreaterThan(0));
    expect(asked()).toEqual([]);
  });
});

describe('a talk’s signed sheet, opened', () => {
  const SHEET = `${URL}/t1/sheet`;
  const link = (ms: number) => ({ id: 'f1', url: 'https://store.test/f1?sig=secret', expiresAt: new Date(Date.now() + ms).toISOString() });
  const asked = () => api.history.get.filter((request) => request.url?.endsWith('/sheet'));
  const unfold = async () => fireEvent.press(await screen.findByText('Chaleur'));
  beforeEach(() => api.onGet(URL).reply(200, page([talk({ hasSheet: true })])));

  it('its link asked for on the press only — kept neither in the query cache, nor on the phone, nor by the image layer', async () => {
    api.onGet(SHEET).reply(200, link(300_000));
    await open();
    await unfold();
    expect(asked()).toEqual([]);
    await fireEvent.press(screen.getByText('Ouvrir la feuille signée'));
    const image = await screen.findByLabelText('Feuille signée');
    expect(JSON.stringify(image.props.source)).toContain('sig=secret');
    expect(image.props.cachePolicy).toBe('none');
    const cached = [...queries.getQueryCache().getAll(), ...queries.getMutationCache().getAll()].map((one) => one.state);
    expect(JSON.stringify(cached)).not.toContain('sig=secret');
    expect(JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()))).not.toContain('sig=secret');
    // Folded then unfolded: nothing was held, it is asked again.
    await unfold();
    await unfold();
    expect(screen.queryByLabelText('Feuille signée')).toBeNull();
    await fireEvent.press(screen.getByText('Ouvrir la feuille signée'));
    await screen.findByLabelText('Feuille signée');
    expect(asked()).toHaveLength(2);
  });

  it('past its expiry the link goes, and may be asked for again', async () => {
    api.onGet(SHEET).reply(() => [200, link(150)]);
    await open();
    await unfold();
    await fireEvent.press(screen.getByText('Ouvrir la feuille signée'));
    await screen.findByLabelText('Feuille signée');
    expect(await screen.findByText('Ouvrir la feuille signée')).toBeTruthy();
    expect(screen.queryByLabelText('Feuille signée')).toBeNull();
  });

  it('a failure is offered again; not found is said', async () => {
    api.onGet(SHEET).reply(500);
    await open();
    await unfold();
    await fireEvent.press(screen.getByText('Ouvrir la feuille signée'));
    const retry = await screen.findByText('Feuille signée indisponible, réessayer');
    api.onGet(SHEET).reply(404, { statusCode: 404, message: 'x' });
    await fireEvent.press(retry);
    expect(await screen.findByText('Feuille signée introuvable')).toBeTruthy();
  });

  it('refused: the rights read again, never offered again; the right gone, the sheet goes with the list', async () => {
    const rights = () => api.history.get.filter((request) => request.url?.endsWith('/me/access')).length;
    api.onGet(SHEET).reply(403, {});
    await open();
    await unfold();
    const before = rights();
    await fireEvent.press(screen.getByText('Ouvrir la feuille signée'));
    expect(await screen.findByText('Feuille signée : accès réservé')).toBeTruthy();
    expect(screen.queryByText(/Ouvrir la feuille|réessayer/)).toBeNull();
    await waitFor(() => expect(rights()).toBe(before + 1));
    expect(asked()).toHaveLength(1);
  });

  it('refused, hse:read gone: the list is read again under what is left', async () => {
    api.onGet(SHEET).reply(() => {
      api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_REPORT]));
      api.onGet(URL).reply(200, page([]));
      return [403, {}];
    });
    await open();
    await unfold();
    await fireEvent.press(screen.getByText('Ouvrir la feuille signée'));
    expect(await screen.findByText('Aucune causerie sur ce chantier.')).toBeTruthy();
    expect(screen.queryByText(/Feuille signée/)).toBeNull();
  });

  it.each([
    ['none kept', [Permission.HSE_READ], false],
    ['not said', [Permission.HSE_READ], undefined],
    ['without hse:read, even from a list read before the right fell', [Permission.HSE_REPORT], true],
  ])('%s: nothing to open', async (_what, permissions, hasSheet) => {
    api.onGet(`${BASE}/me/access`).reply(200, access(permissions));
    api.onGet(URL).reply(200, page([talk(hasSheet === undefined ? {} : { hasSheet })]));
    await open();
    await unfold();
    expect(screen.getByText('Faite par \u2068Karim Chef\u2069')).toBeTruthy();
    expect(screen.queryByText(/feuille/i)).toBeNull();
  });
});

describe('rights read again while the screen is open', () => {
  const rightsAre = async (permissions: Permission[]) => {
    api.onGet(`${BASE}/me/access`).reply(200, access(permissions));
    await act(async () => void (await queries.invalidateQueries({ queryKey: MY_ACCESS_KEY })));
  };
  /** Everything of the talks still in memory, as text. */
  const held = () => JSON.stringify(queries.getQueryCache().findAll({ queryKey: ['hse'] }).map((query) => query.state.data ?? null));

  it('none left: the screen closes, what was read leaves the memory', async () => {
    await open();
    await screen.findByText('Chaleur');
    await rightsAre([Permission.WORKSITE_READ]);
    expect(await screen.findByText('Vous ne pouvez pas lire les causeries de ce chantier.')).toBeTruthy();
    expect(screen.queryByText('Chaleur')).toBeNull();
    expect(held()).not.toMatch(/Hedi|heat/);
    expect(asked()).toHaveLength(1);
  });

  it('hse:read alone taken away: the others’ talks leave at once, one’s own are read', async () => {
    await open();
    await screen.findByText('Chaleur');
    api.onGet(URL).reply(200, page([talk({ id: 't2', topic: { code: 'lifting' }, participants: null })]));
    await rightsAre([Permission.HSE_REPORT]);
    expect(await screen.findByText('Levage')).toBeTruthy();
    expect(screen.getByText('Vous voyez les causeries que vous avez faites vous-même.')).toBeTruthy();
    expect(screen.queryByText('Chaleur')).toBeNull();
    expect(held()).not.toMatch(/Hedi|heat/);
  });

  it('timesheet:read taken away from who reads its own: the names leave', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_REPORT, Permission.TIMESHEET_READ]));
    await open();
    await fireEvent.press(await screen.findByText('Chaleur'));
    expect(screen.getByText(/Hedi Jaziri/)).toBeTruthy();
    api.onGet(URL).reply(200, page([talk({ participants: null })]));
    await rightsAre([Permission.HSE_REPORT]);
    expect(await screen.findByText('Qui était là : réservé')).toBeTruthy();
    expect(held()).not.toMatch(/Hedi/);
  });

  it('« Voir plus » refused: what was read goes, the rights are read again — asked once, not without end', async () => {
    api.onGet(URL).reply(({ params }) => ((params as { cursor?: string }).cursor === undefined ? [200, page([talk()], 'abc')] : [403, {}]));
    await open();
    await screen.findByText('Chaleur');
    const rights = () => api.history.get.filter((request) => request.url?.endsWith('/me/access')).length;
    const before = rights();
    await fireEvent.press(screen.getByText('Voir plus'));
    // The rights still say yes: the list is not shown for all that, and may be asked again.
    expect(await screen.findByText('Les causeries n’ont pas pu être lues. Elles se lisent en ligne seulement.')).toBeTruthy();
    expect(screen.queryByText(/Chaleur|Voir plus|La suite/)).toBeNull();
    await waitFor(() => expect(rights()).toBe(before + 1));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
    expect(held()).not.toMatch(/Hedi|heat/);
    expect(asked()).toHaveLength(2);
    expect(rights()).toBe(before + 1);
  });

  it('hse:read taken away, a sheet open: it goes too', async () => {
    api.onGet(URL).reply(200, page([talk({ hasSheet: true })]));
    api.onGet(`${URL}/t1/sheet`).reply(200, { id: 'f1', url: 'https://store.test/f1', expiresAt: new Date(Date.now() + 300_000).toISOString() });
    await open();
    await fireEvent.press(await screen.findByText('Chaleur'));
    await fireEvent.press(screen.getByText('Ouvrir la feuille signée'));
    await screen.findByLabelText('Feuille signée');
    await rightsAre([Permission.HSE_REPORT]);
    await waitFor(() => expect(screen.queryByLabelText('Feuille signée')).toBeNull());
  });

  it('under the app’s own rule, « Voir plus » refused: asked once, and left at once, what was read never comes back', async () => {
    api.onGet(URL).reply(({ params }) => ((params as { cursor?: string }).cursor === undefined ? [200, page([talk()], 'abc')] : [403, {}]));
    await open('fr', queryClient.getDefaultOptions());
    await fireEvent.press(await screen.findByText('Voir plus'));
    await waitFor(() => expect(asked()).toHaveLength(2));
    await waitFor(() => expect(held()).not.toMatch(/Hedi|heat/));
    await view!.unmount();
    view = undefined;
    expect(held()).not.toMatch(/Hedi|heat/);
    expect(asked()).toHaveLength(2);
  });

  it('« Voir plus » refused, the right gone: said', async () => {
    api.onGet(URL).reply(({ params }) => {
      if ((params as { cursor?: string }).cursor === undefined) {
        return [200, page([talk()], 'abc')];
      }
      api.onGet(`${BASE}/me/access`).reply(200, access([Permission.WORKSITE_READ]));
      return [403, {}];
    });
    await open();
    await fireEvent.press(await screen.findByText('Voir plus'));
    expect(await screen.findByText('Vous ne pouvez pas lire les causeries de ce chantier.')).toBeTruthy();
  });
});
