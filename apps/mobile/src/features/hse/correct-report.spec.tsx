import AsyncStorage from '@react-native-async-storage/async-storage';
import { HseEventKind, HseSeverity, Permission, type IHseEvent } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks, searchParams } from '@/test/mocks';
import { goOnline } from '@/test/network';
import HseEventsRoute from '@/app/hse-events';
import { EventsScreen } from './ui/events-screen';

jest.mock('./hse-ready', () => ({ HSE_READY: true }));
// The route's redirect, seen as a text: the shared setup has no Redirect.
jest.mock('expo-router', () => {
  const mocks = jest.requireActual<typeof import('@/test/mocks')>('@/test/mocks');
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { router: mocks.router, usePreventRemove: mocks.usePreventRemove, Link: 'Link', useLocalSearchParams: () => mocks.searchParams, Redirect: ({ href }: { href: string }) => <Text>{`redirect ${href}`}</Text> };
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
const W1 = '00000000-0000-4000-8000-000000007731';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };
const URL = `${BASE}/worksites/${WS}/hse-events`;
const access = (permissions: Permission[]) => ({ accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: [WS] }] });

/** A report as `hse:read` reads it. */
const full: IHseEvent = {
  id: 'e1',
  worksiteId: WS,
  kind: HseEventKind.ACCIDENT,
  occurredAt: '2026-12-10T08:30:00.000Z',
  taskId: null,
  place: 'PK 2+300',
  description: 'Coupure à la main en déchargeant des bordures.',
  victims: [{ workerId: W1, name: 'Hedi Jaziri' }],
  severity: HseSeverity.FIRST_AID,
  immediateActions: 'Pansement.',
  photos: [{ id: 'f1' }, { id: 'f2' }],
  photoCount: 2,
  reportedByLabel: 'Amel Ben Salah',
  reportedAt: '2026-12-10T09:00:00.000Z',
  cancelled: null,
  closing: null,
  corrections: [{ at: '2026-12-10T10:00:00.000Z', byLabel: 'Karim Chef', reason: 'Mauvais PK' }],
  actions: [{ id: 'a1', text: 'Gants neufs', dueOn: null, ownerLabel: null, doneAt: '2026-12-10T11:00:00.000Z', doneByLabel: null }],
  state: 'open' as IHseEvent['state'],
  updatedAt: '2026-12-10T10:00:00.000Z',
};

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_READ]));
  api.onGet(URL).reply(200, [full]);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

let client: QueryClient;
async function open(node = <EventsScreen worksiteId={WS} />) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <I18nProvider accountLocale="fr" known>
          {node}
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const unfold = async () => fireEvent.press(await screen.findByText('Accident'));


const PUT = `${URL}/e1`;
const manager = () => api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_READ, Permission.HSE_MANAGE]));
const startCorrecting = async () => {
  await unfold();
  await fireEvent.press(screen.getByText('Corriger la déclaration'));
};
const sendWith = async (reason: string) => {
  await fireEvent.changeText(screen.getByLabelText('Pourquoi la corriger'), reason);
  await fireEvent.press(screen.getByText('Enregistrer la correction'));
};

describe('correcting a report, under hse:manage (docs/36 §5)', () => {
  it('without hse:manage: no way to correct', async () => {
    const view = await open();
    await unfold();
    expect(screen.queryByText('Corriger la déclaration')).toBeNull();
    await view.unmount();
  });

  it.each([
    ['cancelled', { cancelled: { at: '2026-12-10T12:00:00.000Z', byLabel: null, reason: 'Doublon' } }],
    ['anonymised', { description: null }],
    ['its photos withheld', { photos: null }],
    ['its hurt withheld', { victims: null }],
  ])('a report %s: no way to correct it — what was not read could not be sent back', async (_, over) => {
    manager();
    api.onGet(URL).reply(200, [{ ...full, ...over }]);
    const view = await open();
    await unfold();
    expect(screen.queryByText('Corriger la déclaration')).toBeNull();
    await view.unmount();
  });

  it('refused: the rights are read again, and what was sent leaves the memory with the form', async () => {
    manager();
    api.onPut(PUT).reply(() => {
      api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_READ]));
      return [403, {}];
    });
    const view = await open();
    await startCorrecting();
    await sendWith('Mauvaise main');
    await waitFor(() => expect(screen.queryByLabelText('Pourquoi la corriger')).toBeNull());
    await waitFor(() => expect(client.getMutationCache().getAll()).toEqual([]));
    await view.unmount();
  });

  it('sends the whole report again: the facts changed, the rest as read, every photo, the updatedAt read, why — trimmed', async () => {
    manager();
    api.onPut(PUT).reply(204);
    const view = await open();
    await startCorrecting();
    await fireEvent.changeText(screen.getByLabelText('Ce qui s’est passé'), '  Coupure au doigt.  ');
    await fireEvent.changeText(screen.getByLabelText('Où (PK, dépôt…)'), '   ');
    await fireEvent.press(screen.getByText('Arrêt de travail'));
    await sendWith('  Mauvaise main  ');
    await waitFor(() => expect(api.history.put).toHaveLength(1));
    expect(JSON.parse(api.history.put[0]!.data as string)).toEqual({
      kind: HseEventKind.ACCIDENT,
      occurredAt: full.occurredAt,
      taskId: null,
      description: 'Coupure au doigt.',
      place: null,
      immediateActions: 'Pansement.',
      victims: [W1],
      severity: HseSeverity.LOST_TIME,
      photoIds: ['f1', 'f2'],
      reason: 'Mauvaise main',
      updatedAt: full.updatedAt,
    });
    await waitFor(() => expect(screen.queryByText('Enregistrer la correction')).toBeNull());
    expect(api.history.get.filter((request) => request.url?.endsWith('/hse-events')).length).toBeGreaterThan(1);
    await view.unmount();
  });

  it('a near miss: neither hurt nor severity sent', async () => {
    manager();
    api.onGet(URL).reply(200, [{ ...full, kind: HseEventKind.NEAR_MISS, victims: [], severity: null }]);
    api.onPut(PUT).reply(204);
    const view = await open();
    await fireEvent.press(await screen.findByText('Presqu’accident'));
    await fireEvent.press(screen.getByText('Corriger la déclaration'));
    await sendWith('Précision');
    await waitFor(() => expect(api.history.put).toHaveLength(1));
    const body = JSON.parse(api.history.put[0]!.data as string) as Record<string, unknown>;
    expect(body).not.toHaveProperty('victims');
    expect(body).not.toHaveProperty('severity');
    await view.unmount();
  });

  it.each([
    ['no reason', () => sendWith('   '), 'Dites pourquoi.'],
    ['the facts emptied', async () => {
      await fireEvent.changeText(screen.getByLabelText('Ce qui s’est passé'), '  ');
      await sendWith('Erreur');
    }, 'Dites ce qui s’est passé.'],
  ])('%s: said, nothing sent', async (_, act_, said) => {
    manager();
    const view = await open();
    await startCorrecting();
    await act_();
    expect(await screen.findByText(said)).toBeTruthy();
    expect(api.history.put).toEqual([]);
    await view.unmount();
  });

  it('changed under the open form: what is sent says the report it was filled from — and opened again, the one read since', async () => {
    manager();
    api.onPut(PUT).networkError();
    const view = await open();
    await startCorrecting();
    api.onGet(URL).reply(200, [{ ...full, description: 'Coupure à la main gauche.', updatedAt: '2026-12-11T09:00:00.000Z' }]);
    await sendWith('Erreur');
    await screen.findByText(/^Pas de réponse/);
    await waitFor(() => expect(api.history.get.filter((request) => request.url?.endsWith('/hse-events')).length).toBeGreaterThan(1));
    await act(async () => new Promise((done) => setTimeout(done, 20)));
    await fireEvent.press(screen.getByText('Enregistrer la correction'));
    await waitFor(() => expect(api.history.put).toHaveLength(2));
    const sent = () => api.history.put.map((request) => JSON.parse(request.data as string) as { updatedAt: string; description: string });
    expect(sent()[1]).toMatchObject({ updatedAt: full.updatedAt, description: full.description });

    await fireEvent.press(screen.getByText('Fermer'));
    await fireEvent.press(screen.getByText('Corriger la déclaration'));
    expect(screen.queryByText(/^Pas de réponse/)).toBeNull();
    await sendWith('Main gauche');
    await waitFor(() => expect(api.history.put).toHaveLength(3));
    expect(sent()[2]).toMatchObject({ updatedAt: '2026-12-11T09:00:00.000Z', description: 'Coupure à la main gauche.' });
    await view.unmount();
  });

  it.each([
    ['changed in between (409)', (mock: MockAdapter) => mock.onPut(PUT).reply(409, { statusCode: 409, message: 'stale', errors: [{ field: 'updatedAt', code: 'form.errors.stale', message: 'stale' }] }), 'La déclaration a changé entre-temps : relisez-la, puis recommencez.'],
    ['a photo missing', (mock: MockAdapter) => mock.onPut(PUT).reply(400, { statusCode: 400, message: 'bad', errors: [{ field: 'photoIds', code: 'hse.errors.photoRemoved', message: 'bad' }] }), 'Une photo de la déclaration manque : relisez-la, puis recommencez.'],
    ['no answer', (mock: MockAdapter) => mock.onPut(PUT).networkError(), 'Pas de réponse : c’est peut-être fait. La liste est relue : vérifiez avant de recommencer.'],
    ['why refused (cancelNeedsReason as the web)', (mock: MockAdapter) => mock.onPut(PUT).reply(400, { statusCode: 400, message: 'bad', errors: [{ field: 'reason', code: 'hse.errors.reasonRequired', message: 'bad' }] }), 'Dites pourquoi.'],
    ['why too long', (mock: MockAdapter) => mock.onPut(PUT).reply(400, { statusCode: 400, message: 'bad', errors: [{ field: 'reason', code: 'hse.errors.reasonTooLong', message: 'bad', params: { max: 500 } }] }), 'Trop long.'],
    ['a field refused for a reason this phone has no words for', (mock: MockAdapter) => mock.onPut(PUT).reply(400, { statusCode: 400, message: 'bad', errors: [{ field: 'place', code: 'hse.errors.somethingNew', message: 'bad' }] }), 'Un champ de la déclaration n’est pas valide.'],
    ['any other refusal', (mock: MockAdapter) => mock.onPut(PUT).reply(404, { statusCode: 404, message: 'none' }), 'La correction n’a pas abouti. Réessayez.'],
  ])('%s: said, the form kept open', async (_, answer, said) => {
    manager();
    answer(api);
    const view = await open();
    await startCorrecting();
    await sendWith('Erreur');
    expect(await screen.findByText(said)).toBeTruthy();
    expect(screen.getByText('Enregistrer la correction')).toBeTruthy();
    const raw = JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));
    expect(raw).not.toMatch(/Erreur|Coupure/);
    await view.unmount();
  });
});

describe('the route', () => {
  it.each(['../me', 'abc', `${WS}/x`, ''])('a link with worksite « %s »: home, nothing read', async (bad) => {
    searchParams.worksite = bad;
    const view = await open(<HseEventsRoute />);
    expect(await screen.findByText('redirect /')).toBeTruthy();
    await act(async () => undefined);
    expect(api.history.get.filter((request) => request.url?.includes('/hse-events'))).toEqual([]);
    await view.unmount();
  });

  it('a worksite id: its reports', async () => {
    searchParams.worksite = WS;
    const view = await open(<HseEventsRoute />);
    expect(await screen.findByText('Accident')).toBeTruthy();
    await view.unmount();
  });
});
