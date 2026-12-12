import AsyncStorage from '@react-native-async-storage/async-storage';
import { HSE_ERRORS, HseEventKind, HseSeverity, Permission, type IHseAction, type IHseEvent } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { Alert, type AlertButton } from 'react-native';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { goBack, resetMocks } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { EventsScreen } from './ui/events-screen';

jest.mock('./hse-ready', () => ({ HSE_READY: true }));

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

let queries: QueryClient;
async function open(node = <EventsScreen worksiteId={WS} />) {
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <I18nProvider accountLocale="fr" known>
          {node}
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const unfold = async () => fireEvent.press(await screen.findByText('Accident'));


const manager = [Permission.HSE_READ, Permission.HSE_MANAGE];
const ACTIONS = `${URL}/e1/actions`;
const todo: IHseAction = { id: 'a9', text: 'Gants neufs', dueOn: null, ownerLabel: null, doneAt: null, doneByLabel: null };
const bare: IHseEvent = { ...full, actions: [] };
const PATH = URL.replace(BASE, '');
const posted = () => api.history.post.filter((request) => request.url?.startsWith(PATH)).map((request) => ({ url: request.url, body: request.data ? (JSON.parse(request.data as string) as Record<string, unknown>) : null }));

describe('deciding what follows a report, under hse:manage and hse:read (docs/36 §2.3)', () => {
  let alert: jest.SpyInstance;
  let view: Awaited<ReturnType<typeof open>>;
  beforeEach(() => {
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    api.onGet(`${BASE}/me/access`).reply(200, access(manager));
    api.onGet(URL).reply(200, [bare]);
  });
  afterEach(async () => {
    alert.mockRestore();
    await view.unmount();
  });
  const answer = (label: string) => act(async () => (alert.mock.lastCall![2] as AlertButton[]).find((button) => button.text === label)!.onPress?.());
  const start = async () => {
    view = await open();
    await unfold();
  };
  it.each([
    ['hse:read alone', [Permission.HSE_READ], bare],
    ['hse:manage without hse:read', [Permission.HSE_MANAGE, Permission.HSE_REPORT], bare],
    ['a cancelled report', manager, { ...bare, cancelled: { at: '2026-12-11T09:00:00.000Z', byLabel: null, reason: 'Doublon' } }],
  ])('%s: nothing to decide', async (_case, permissions, event) => {
    api.onGet(`${BASE}/me/access`).reply(200, access(permissions));
    api.onGet(URL).reply(200, [{ ...event, actions: [todo] }]);
    await start();
    expect(screen.getByText('Gants neufs')).toBeTruthy();
    for (const label of ['Marquer faite', 'Retirer la suite', 'Clore sans suite', 'Annuler la déclaration']) {
      expect(screen.queryByText(label)).toBeNull();
    }
  });

  describe('done', () => {
    beforeEach(() => api.onGet(URL).reply(200, [{ ...bare, actions: [todo] }]));

    it('asked first, as nothing takes it back; then sent, and read again', async () => {
      api.onPost(`${ACTIONS}/a9/done`).reply(200, {});
      await start();
      await fireEvent.press(screen.getByText('Marquer faite'));
      expect(alert).toHaveBeenCalledWith('Marquer faite', 'On ne peut pas revenir dessus.', expect.anything());
      await answer('Pas encore');
      expect(posted()).toEqual([]);
      api.onGet(URL).reply(200, [{ ...bare, actions: [{ ...todo, doneAt: '2026-12-11T09:00:00.000Z' }] }]);
      await answer('Marquer faite');
      expect(await screen.findByText('Faite')).toBeTruthy();
      expect(posted()).toEqual([{ url: `${ACTIONS.replace(BASE, '')}/a9/done`, body: null }]);
      // Done: neither again, nor withdrawn.
      expect(screen.queryByText('Marquer faite')).toBeNull();
      expect(screen.queryByText('Retirer la suite')).toBeNull();
    });

    it('no answer: it may be done — said, and the list read again', async () => {
      api.onPost(`${ACTIONS}/a9/done`).networkError();
      await start();
      await fireEvent.press(screen.getByText('Marquer faite'));
      await answer('Marquer faite');
      expect(await screen.findByText('Pas de réponse : c’est peut-être fait. La liste est relue : vérifiez avant de recommencer.')).toBeTruthy();
      expect(screen.getByText('À faire')).toBeTruthy();
      await waitFor(() => expect(api.history.get.filter((request) => request.url === PATH)).toHaveLength(2));
    });

    it.each([
      [HSE_ERRORS.actionAlreadyDone, 'Cette suite était déjà marquée faite : la liste a été mise à jour.'],
      [HSE_ERRORS.actionWithdrawn, 'Cette suite a déjà été retirée : la liste a été mise à jour.'],
    ])('decided by another in between (%s): said', async (code, said) => {
      api.onPost(`${ACTIONS}/a9/done`).reply(409, { errors: [{ field: 'actionId', code, message: '' }] });
      await start();
      await fireEvent.press(screen.getByText('Marquer faite'));
      await answer('Marquer faite');
      expect(await screen.findByText(said)).toBeTruthy();
    });

    it('refused: the rights are read again, and nothing is offered any more', async () => {
      api.onPost(`${ACTIONS}/a9/done`).reply(() => {
        api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_READ]));
        return [403, {}];
      });
      await start();
      await fireEvent.press(screen.getByText('Marquer faite'));
      await answer('Marquer faite');
      await waitFor(() => expect(screen.queryByText('Marquer faite')).toBeNull());
      expect(screen.getByText('Gants neufs')).toBeTruthy();
    });
  });

  it('withdrawn with why, trimmed — never without', async () => {
    api.onGet(URL).reply(200, [{ ...bare, actions: [todo] }]);
    api.onPost(`${ACTIONS}/a9/withdraw`).reply(200, {});
    await start();
    await fireEvent.press(screen.getByText('Retirer la suite'));
    await fireEvent.press(screen.getByText('Retirer la suite'));
    expect(screen.getByText('Dites pourquoi.')).toBeTruthy();
    expect(posted()).toEqual([]);
    await fireEvent.changeText(screen.getByLabelText('Pourquoi la retirer'), ' Mauvais accident ');
    api.onGet(URL).reply(200, [{ ...bare, actions: [{ ...todo, withdrawn: { at: '2026-12-11T09:00:00.000Z', byLabel: null, reason: 'Mauvais accident' } }] }]);
    await fireEvent.press(screen.getByText('Retirer la suite'));
    expect(await screen.findByText('Retirée')).toBeTruthy();
    expect(posted()).toEqual([{ url: `${ACTIONS.replace(BASE, '')}/a9/withdraw`, body: { reason: 'Mauvais accident' } }]);
    expect(screen.queryByText('Marquer faite')).toBeNull();
  });

  describe('closing with no action', () => {
    it('an accident nothing is decided of: with why', async () => {
      api.onPost(`${URL}/e1/close`).reply(200, {});
      await start();
      await fireEvent.press(screen.getByText('Clore sans suite'));
      await fireEvent.changeText(screen.getByLabelText('Pourquoi aucune suite'), 'Rien à faire');
      await fireEvent.press(screen.getByText('Clore sans suite'));
      await waitFor(() => expect(posted()).toEqual([{ url: `${URL.replace(BASE, '')}/e1/close`, body: { reason: 'Rien à faire' } }]));
      // Taken: folded without a question, and why it was closed leaves the memory with the form.
      await unfold();
      expect(alert).not.toHaveBeenCalled();
      expect(screen.queryByLabelText('Pourquoi aucune suite')).toBeNull();
      await waitFor(() => expect(queries.getMutationCache().getAll()).toEqual([]));
    });

    const closing = { at: '2026-12-11T09:00:00.000Z', byLabel: null, reason: 'Rien' };
    it.each([
      ['an action that counts', { actions: [todo] }, false],
      ['only withdrawn ones', { actions: [{ ...todo, withdrawn: closing }] }, true],
      ['closed already', { closing }, false],
      ['a near miss', { kind: HseEventKind.NEAR_MISS, victims: null, severity: null }, false],
    ])('%s', async (_case, more, offered) => {
      api.onGet(URL).reply(200, [{ ...bare, ...more }]);
      view = await open();
      await fireEvent.press(await screen.findByText(/^(Accident|Presqu’accident)$/));
      expect(screen.queryAllByText('Clore sans suite')).toHaveLength(offered ? 1 : 0);
    });

    it('decided otherwise by another in between: said', async () => {
      api.onPost(`${URL}/e1/close`).reply(409, { errors: [{ field: 'eventId', code: HSE_ERRORS.notClosable, message: '' }] });
      await start();
      await fireEvent.press(screen.getByText('Clore sans suite'));
      await fireEvent.changeText(screen.getByLabelText('Pourquoi aucune suite'), 'Rien à faire');
      await fireEvent.press(screen.getByText('Clore sans suite'));
      expect(await screen.findByText('Cet accident ne peut plus être clos sans suite : la liste a été mise à jour.')).toBeTruthy();
    });
  });

  describe('something typed, and left', () => {
    const left = jest.fn();
    beforeEach(() => left.mockClear());

    it.each([
      ['why close', 'Clore sans suite', 'Pourquoi aucune suite'],
      ['why cancel', 'Annuler la déclaration', 'Pourquoi l’annuler'],
      ['a correction', 'Corriger la déclaration', 'Ce qui s’est passé'],
    ])('%s: asked first, going back or folding the report', async (_case, opens, field) => {
      await start();
      await fireEvent.press(screen.getByText(opens));
      goBack(left);
      expect(left).toHaveBeenCalledTimes(1);
      await fireEvent.changeText(screen.getByLabelText(field), 'Quelque chose');
      goBack(left);
      expect(left).toHaveBeenCalledTimes(1);
      expect(alert).toHaveBeenLastCalledWith('Saisie non envoyée', 'Ce que vous avez saisi sera perdu.', expect.anything());
      await unfold();
      await answer('Continuer la saisie');
      expect(screen.getByLabelText(field).props.value).toBe('Quelque chose');
      await unfold();
      await answer('Abandonner la saisie');
      expect(screen.queryByLabelText(field)).toBeNull();
      // Gone: nothing more to ask.
      goBack(left);
      expect(left).toHaveBeenCalledTimes(2);
    });
  });
});
