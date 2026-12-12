import AsyncStorage from '@react-native-async-storage/async-storage';
import { HSE_ERRORS, HseEventKind, HseSeverity, Permission, type IHseAction, type IHseEvent } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { Alert, type AlertButton } from 'react-native';
import { SessionProvider } from '@/features/session/session-provider';
import { MY_ACCESS_KEY } from '@/features/session/use-permission';
import { apiClient, sessionClient, SessionChangedError, underThisSession } from '@/shared/api/http-client';
import { signOut } from '@/shared/api/session';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { goBack, resetMocks } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { dayOf } from '@/shared/lib/site-day';
import { pressTwice } from '@/test/press-twice';
import { addHseAction } from './api';
import { hseEventsKey, hseOwnersKey } from './queries';
import { EventsScreen } from './ui/events-screen';

let mockKeys = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `key-${++mockKeys}` }));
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
const OWNER = '00000000-0000-4000-8000-0000000000f1';
const ACTIONS = `${URL}/e1/actions`;
const todo: IHseAction = { id: 'a9', text: 'Gants neufs', dueOn: null, ownerLabel: null, doneAt: null, doneByLabel: null };
const bare: IHseEvent = { ...full, actions: [] };
const PATH = URL.replace(BASE, '');
const posted = () => api.history.post.filter((request) => request.url?.startsWith(PATH)).map((request) => ({ url: request.url, body: request.data ? (JSON.parse(request.data as string) as Record<string, unknown>) : null }));
const reads = () => api.history.get.filter((request) => request.url === PATH).length;

describe('deciding what follows a report, under hse:manage and hse:read (docs/36 §2.3)', () => {
  let alert: jest.SpyInstance;
  let view: Awaited<ReturnType<typeof open>>;
  beforeEach(() => {
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    api.onGet(`${BASE}/me/access`).reply(200, access(manager));
    api.onGet(URL).reply(200, [bare]);
    api.onGet(`${URL}/owners`).reply(200, [{ id: OWNER, label: 'Karim Chef', email: 'k@b.tn' }]);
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
  const startAdding = async () => {
    await start();
    await fireEvent.press(screen.getByText('Ajouter une suite'));
    await screen.findByText('\u2068Karim Chef\u2069');
  };
  const type = (said: string) => fireEvent.changeText(screen.getByLabelText('Ce qui doit être fait'), said);
  const send = () => fireEvent.press(screen.getByText('Ajouter la suite'));

  it.each([
    ['hse:read alone', [Permission.HSE_READ], bare],
    ['hse:manage without hse:read', [Permission.HSE_MANAGE, Permission.HSE_REPORT], bare],
    ['an anonymised report', manager, { ...bare, description: null, place: null, immediateActions: null }],
    ['a cancelled report', manager, { ...bare, cancelled: { at: '2026-12-11T09:00:00.000Z', byLabel: null, reason: 'Doublon' } }],
  ])('%s: nothing to decide, the owners never asked', async (_case, permissions, event) => {
    api.onGet(`${BASE}/me/access`).reply(200, access(permissions));
    api.onGet(URL).reply(200, [{ ...event, actions: [todo] }]);
    await start();
    expect(screen.getByText('Gants neufs')).toBeTruthy();
    for (const label of ['Ajouter une suite', 'Marquer faite', 'Retirer la suite', 'Clore sans suite', 'Annuler la déclaration']) {
      expect(screen.queryByText(label)).toBeNull();
    }
    expect(api.history.get.filter((request) => request.url?.endsWith('/owners'))).toEqual([]);
  });

  it('an anonymised report, read without deciding: nobody is sent to the manager for it', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_READ]));
    api.onGet(URL).reply(200, [{ ...bare, actions: [todo] }]);
    await start();
    expect(screen.getByText(/^Une suite est faite \?/)).toBeTruthy();
    await view.unmount();
    api.onGet(URL).reply(200, [{ ...bare, description: null, actions: [{ ...todo, text: null }] }]);
    await start();
    expect(screen.queryByText(/^Une suite est faite \?/)).toBeNull();
  });

  describe('adding an action', () => {
    it('what, who and for when: sent trimmed, then read again and the form closed', async () => {
      api.onPost(ACTIONS).reply(201, {});
      await startAdding();
      await type('  Baliser la fouille  ');
      expect(screen.queryByText(/ne prévient pas cette personne/)).toBeNull();
      await fireEvent.press(screen.getByText('\u2068Karim Chef\u2069'));
      expect(screen.getByText('L’application ne prévient pas cette personne : dites-le-lui.')).toBeTruthy();
      await fireEvent.press(screen.getByText('Dans 3 jours'));
      api.onGet(URL).reply(200, [{ ...bare, actions: [{ ...todo, text: 'Baliser la fouille' }] }]);
      await send();
      expect(await screen.findByText('Baliser la fouille')).toBeTruthy();
      expect(screen.queryByLabelText('Ce qui doit être fait')).toBeNull();
      expect(posted()).toEqual([{ url: ACTIONS.replace(BASE, ''), body: { requestId: expect.any(String), text: 'Baliser la fouille', ownerId: OWNER, dueOn: dayOf(new Date(), -3) } }]);
    });

    it('nothing written: said, nothing sent; nobody and no day are fine', async () => {
      api.onPost(ACTIONS).reply(201, {});
      await startAdding();
      await type('   ');
      await send();
      expect(screen.getByText('Dites ce qui doit être fait.')).toBeTruthy();
      expect(posted()).toEqual([]);
      await type('Baliser');
      await send();
      await waitFor(() => expect(posted()).toHaveLength(1));
      expect(posted()[0]!.body).toMatchObject({ ownerId: null, dueOn: null });
    });

    it('the owners: their name alone, gone from memory with the form, never on the phone', async () => {
      await startAdding();
      const owners = () => queries.getQueryData(hseOwnersKey(ME.id, WS));
      expect(owners()).toEqual([{ id: OWNER, label: 'Karim Chef' }]);
      await fireEvent.press(screen.getByText('Fermer'));
      await act(() => new Promise((done) => setTimeout(done, 20)));
      expect(owners()).toBeUndefined();
      expect(JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()))).not.toMatch(/Karim|0000000000f1/);
    });

    it('the owners unreadable: said, the action still added', async () => {
      api.onGet(`${URL}/owners`).reply(500);
      api.onPost(ACTIONS).reply(201, {});
      await start();
      await fireEvent.press(screen.getByText('Ajouter une suite'));
      expect(await screen.findByText(/la suite peut être ajoutée sans responsable/)).toBeTruthy();
      await type('Baliser');
      await send();
      await waitFor(() => expect(posted()).toHaveLength(1));
    });

    it('an owner gone from the worksite since: said, the choice taken off, the text kept', async () => {
      api.onPost(ACTIONS).reply(400, { errors: [{ field: 'ownerId', code: HSE_ERRORS.ownerNotOnWorksite, message: '' }] });
      await startAdding();
      await type('Baliser');
      await fireEvent.press(screen.getByText('\u2068Karim Chef\u2069'));
      api.onGet(`${URL}/owners`).reply(200, []);
      await send();
      expect(await screen.findByText('Cette personne n’a plus accès au chantier : choisissez-en une autre.')).toBeTruthy();
      // The list read again: no longer offered.
      await waitFor(() => expect(screen.queryByText('\u2068Karim Chef\u2069')).toBeNull());
      expect(screen.getByLabelText('Personne pour l’instant').props.accessibilityState).toMatchObject({ selected: true });
      expect(screen.getByLabelText('Ce qui doit être fait').props.value).toBe('Baliser');
    });

    it.each([
      [400, 'dueOn', HSE_ERRORS.dueInPast, 'Ce jour est déjà passé : choisissez-en un autre.'],
      [409, 'eventId', HSE_ERRORS.tooManyActions, 'Cette déclaration a déjà le plus grand nombre de suites possible.'],
    ])('refused (%s, %s): why, in words', async (status, field, code, said) => {
      api.onPost(ACTIONS).reply(status, { errors: [{ field, code, message: '' }] });
      await startAdding();
      await type('Baliser');
      await send();
      expect(await screen.findByText(said)).toBeTruthy();
    });

    it('pressed twice in the same instant: sent once', async () => {
      api.onPost(ACTIONS).reply(201, {});
      await startAdding();
      await type('Baliser');
      await pressTwice(screen.getByText('Ajouter la suite'));
      await waitFor(() => expect(screen.queryByLabelText('Ce qui doit être fait')).toBeNull());
      expect(posted()).toHaveLength(1);
    });

    it('under the session it was pressed in, or not at all', async () => {
      api.onPost(ACTIONS).reply(201, {});
      const before = underThisSession();
      await signOut();
      await expect(addHseAction(WS, 'e1', { requestId: 'key-1', text: 'Baliser' }, before)).rejects.toBeInstanceOf(SessionChangedError);
      expect(posted()).toEqual([]);
      view = await open();
    });

    it.each([
      ['no network', () => api.onPost(ACTIONS).networkErrorOnce(), /Renvoyez-la telle quelle/],
      ['a server that failed', () => api.onPost(ACTIONS).replyOnce(502), /Renvoyez-la telle quelle/],
      ['a server that gave up waiting', () => api.onPost(ACTIONS).replyOnce(408), /Renvoyez-la telle quelle/],
    ])('%s, sent again as it was: the same key', async (_case, fail, said) => {
      fail();
      api.onPost(ACTIONS).reply(201, {});
      await startAdding();
      await type('Baliser');
      await send();
      expect(await screen.findByText(said)).toBeTruthy();
      await send();
      await waitFor(() => expect(posted()).toHaveLength(2));
      expect(posted()[0]!.body!.requestId).toMatch(/^key-/);
      expect(posted()[1]).toEqual(posted()[0]);
    });

    it('a refusal, then changed: a new key, no reading first', async () => {
      api.onPost(ACTIONS).replyOnce(400, { errors: [{ field: 'text', code: HSE_ERRORS.invalid, message: '' }] });
      api.onPost(ACTIONS).reply(201, {});
      await startAdding();
      await type('Baliser');
      await send();
      expect(await screen.findByText('Un champ de la déclaration n’est pas valide.')).toBeTruthy();
      const before = reads();
      await type('Baliser la fouille');
      await send();
      await waitFor(() => expect(posted()).toHaveLength(2));
      expect(posted()[1]!.body!.requestId).not.toBe(posted()[0]!.body!.requestId);
      // Only the list read again after the answer, none before the sending.
      await waitFor(() => expect(reads()).toBe(before + 1));
    });

    describe('no answer, then changed', () => {
      const cut = async () => {
        api.onPost(ACTIONS).networkErrorOnce();
        api.onPost(ACTIONS).reply(201, {});
        await startAdding();
        await type('Baliser');
        await send();
        await screen.findByText(/^Pas de réponse/);
        await type('Baliser la fouille');
      };

      it('the first one is there after all: said, nothing sent — once more, it is another one', async () => {
        await cut();
        api.onGet(URL).reply(200, [{ ...bare, actions: [{ ...todo, text: 'Baliser' }] }]);
        await send();
        expect(await screen.findByText(/^La première suite est bien enregistrée/)).toBeTruthy();
        // Read again for this, the reports still leave the memory a minute after the screen.
        expect(queries.getQueryCache().find({ queryKey: [...hseEventsKey(ME.id, WS), 'all'] })!.gcTime).toBe(60_000);
        // « Dans la liste »: the one on the screen, read again.
        expect(screen.getByText('Baliser')).toBeTruthy();
        expect(posted()).toHaveLength(1);
        expect(screen.getByLabelText('Ce qui doit être fait').props.value).toBe('Baliser la fouille');
        await send();
        await waitFor(() => expect(posted()).toHaveLength(2));
        expect(posted()[1]!.body!.requestId).not.toBe(posted()[0]!.body!.requestId);
      });

      it('it is not there: the new one goes, under a new key', async () => {
        await cut();
        // Another's, for another day: not mine.
        api.onGet(URL).reply(200, [{ ...bare, actions: [{ ...todo, text: 'Baliser', dueOn: '2026-12-30' }] }]);
        await send();
        await waitFor(() => expect(posted()).toHaveLength(2));
        expect(posted()[1]!.body).toMatchObject({ text: 'Baliser la fouille' });
        expect(posted()[1]!.body!.requestId).not.toBe(posted()[0]!.body!.requestId);
      });

      it('refused meanwhile on a second sending as it was: that says nothing of the first — still looked up', async () => {
        api.onPost(ACTIONS).networkErrorOnce();
        api.onPost(ACTIONS).replyOnce(429);
        await startAdding();
        await type('Baliser');
        await send();
        await screen.findByText(/^Pas de réponse/);
        await send();
        await screen.findByText(/La suite n’a pas été ajoutée/);
        await type('Baliser la fouille');
        api.onGet(URL).reply(200, [{ ...bare, actions: [{ ...todo, text: 'Baliser' }] }]);
        await send();
        expect(await screen.findByText(/^La première suite est bien enregistrée/)).toBeTruthy();
        expect(posted()).toHaveLength(2);
      });

      it('the screen gone while the report is read again: nothing sent', async () => {
        await cut();
        let give: (value: [number, unknown]) => void = () => undefined;
        api.onGet(URL).reply(() => new Promise((resolve) => (give = resolve)));
        const before = reads();
        await send();
        await waitFor(() => expect(reads()).toBe(before + 1));
        await view.unmount();
        await act(async () => give([200, [bare]]));
        await act(() => new Promise((done) => setTimeout(done, 20)));
        expect(posted()).toHaveLength(1);
        view = await open();
      });

      it('the report cannot be read again: said, nothing sent', async () => {
        await cut();
        api.onGet(URL).networkError();
        await send();
        expect(await screen.findByText(/^La première suite est peut-être déjà enregistrée/)).toBeTruthy();
        expect(posted()).toHaveLength(1);
      });
    });

    it('no answer, then closed and opened again: the same content goes under the same key — once recorded, another one under its own', async () => {
      api.onPost(ACTIONS).networkErrorOnce();
      api.onPost(ACTIONS).reply(201, {});
      await startAdding();
      await type('Baliser');
      await send();
      await screen.findByText(/^Pas de réponse/);
      const again = async () => {
        await fireEvent.press(await screen.findByText('Ajouter une suite'));
        await screen.findByText('\u2068Karim Chef\u2069');
        await type('Baliser');
        await send();
      };
      await fireEvent.press(screen.getByText('Fermer'));
      // The report folded too, then unfolded.
      await unfold();
      expect(screen.queryByText('Ajouter une suite')).toBeNull();
      await unfold();
      await again();
      await waitFor(() => expect(posted()).toHaveLength(2));
      expect(posted()[1]!.body).toEqual(posted()[0]!.body);
      await again();
      await waitFor(() => expect(posted()).toHaveLength(3));
      expect(posted()[2]!.body!.requestId).not.toBe(posted()[0]!.body!.requestId);
    });

    it('no answer, then the right taken away and given back: nothing of the first one is left', async () => {
      api.onPost(ACTIONS).networkErrorOnce();
      api.onPost(ACTIONS).reply(201, {});
      await startAdding();
      await type('Baliser');
      await send();
      await screen.findByText(/^Pas de réponse/);
      const now = async (permissions: Permission[]) => {
        api.onGet(`${BASE}/me/access`).reply(200, access(permissions));
        await act(async () => queries.invalidateQueries({ queryKey: MY_ACCESS_KEY }));
      };
      await now([Permission.HSE_READ]);
      await waitFor(() => expect(screen.queryByLabelText('Ce qui doit être fait')).toBeNull());
      await now(manager);
      await fireEvent.press(await screen.findByText('Ajouter une suite'));
      await screen.findByText('\u2068Karim Chef\u2069');
      await type('Baliser');
      await send();
      await waitFor(() => expect(posted()).toHaveLength(2));
      expect(posted()[1]!.body!.requestId).not.toBe(posted()[0]!.body!.requestId);
    });

    it('one saying the same was there before the sending: never taken for it', async () => {
      api.onGet(URL).reply(200, [{ ...bare, actions: [{ ...todo, text: 'Baliser' }] }]);
      api.onPost(ACTIONS).networkErrorOnce();
      api.onPost(ACTIONS).reply(201, {});
      await startAdding();
      await type('Baliser');
      await send();
      await screen.findByText(/^Pas de réponse/);
      await type('Baliser encore');
      await send();
      await waitFor(() => expect(posted()).toHaveLength(2));
    });

    it('fifty already, the withdrawn ones included: none to add', async () => {
      const many = (count: number) => Array.from({ length: count }, (_, index) => ({ ...todo, id: `m${index}`, withdrawn: { at: '2026-12-11T09:00:00.000Z', byLabel: null, reason: 'x' } }));
      api.onGet(URL).reply(200, [{ ...bare, actions: many(50) }]);
      await start();
      expect(screen.queryByText('Ajouter une suite')).toBeNull();
      await view.unmount();
      api.onGet(URL).reply(200, [{ ...bare, actions: many(49) }]);
      await start();
      expect(screen.getByText('Ajouter une suite')).toBeTruthy();
    });
  });

  describe('done', () => {
    beforeEach(() => api.onGet(URL).reply(200, [{ ...bare, actions: [todo] }]));

    it('asked first, as nothing takes it back; then sent, and read again', async () => {
      api.onPost(`${ACTIONS}/a9/done`).reply(200, {});
      await start();
      await fireEvent.press(screen.getByText('Marquer faite'));
      expect(alert).not.toHaveBeenCalled();
      expect(screen.getByText('On ne peut pas revenir dessus.')).toBeTruthy();
      await fireEvent.press(screen.getByText('Pas encore'));
      expect(screen.queryByText('On ne peut pas revenir dessus.')).toBeNull();
      expect(posted()).toEqual([]);
      await fireEvent.press(screen.getByText('Marquer faite'));
      api.onGet(URL).reply(200, [{ ...bare, actions: [{ ...todo, doneAt: '2026-12-11T09:00:00.000Z' }] }]);
      await fireEvent.press(screen.getByText('Marquer faite'));
      expect(await screen.findByText('Faite')).toBeTruthy();
      expect(posted()).toEqual([{ url: `${ACTIONS.replace(BASE, '')}/a9/done`, body: null }]);
      // Done: neither again, nor withdrawn.
      expect(screen.queryByText('Marquer faite')).toBeNull();
      expect(screen.queryByText('Retirer la suite')).toBeNull();
    });

    it('the session over while the question is open: gone with the screen, nothing sent', async () => {
      api.onPost(`${ACTIONS}/a9/done`).reply(200, {});
      await start();
      await fireEvent.press(screen.getByText('Marquer faite'));
      expect(screen.getByText('On ne peut pas revenir dessus.')).toBeTruthy();
      await act(() => signOut());
      await waitFor(() => expect(screen.queryByText('On ne peut pas revenir dessus.')).toBeNull());
      expect(posted()).toEqual([]);
    });

    it('no answer: it may be done — said, and the list read again', async () => {
      api.onPost(`${ACTIONS}/a9/done`).networkError();
      await start();
      await fireEvent.press(screen.getByText('Marquer faite'));
      await fireEvent.press(screen.getByText('Marquer faite'));
      expect(await screen.findByText('Pas de réponse : c’est peut-être fait. La liste est relue : vérifiez avant de recommencer.')).toBeTruthy();
      expect(screen.getByText('À faire')).toBeTruthy();
      // Asked anew: one more press never sends it by itself.
      expect(screen.queryByText('On ne peut pas revenir dessus.')).toBeNull();
      await waitFor(() => expect(api.history.get.filter((request) => request.url === PATH)).toHaveLength(2));
    });

    it.each([
      [HSE_ERRORS.actionAlreadyDone, 'Cette suite était déjà marquée faite : la liste a été mise à jour.'],
      [HSE_ERRORS.actionWithdrawn, 'Cette suite a déjà été retirée : la liste a été mise à jour.'],
    ])('decided by another in between (%s): said', async (code, said) => {
      api.onPost(`${ACTIONS}/a9/done`).reply(409, { errors: [{ field: 'actionId', code, message: '' }] });
      await start();
      await fireEvent.press(screen.getByText('Marquer faite'));
      await fireEvent.press(screen.getByText('Marquer faite'));
      expect(await screen.findByText(said)).toBeTruthy();
    });

    it('refused: the rights are read again, and nothing is offered any more', async () => {
      api.onPost(`${ACTIONS}/a9/done`).reply(() => {
        api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_READ]));
        return [403, {}];
      });
      await start();
      await fireEvent.press(screen.getByText('Marquer faite'));
      await fireEvent.press(screen.getByText('Marquer faite'));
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
      ['an action', 'Ajouter une suite', 'Ce qui doit être fait'],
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

    it('an owner or a day alone is something too', async () => {
      await startAdding();
      await fireEvent.press(screen.getByText('Demain'));
      goBack(left);
      expect(left).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByText('Sans date'));
      await fireEvent.press(screen.getByText('\u2068Karim Chef\u2069'));
      goBack(left);
      expect(left).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByText('Personne pour l’instant'));
      goBack(left);
      expect(left).toHaveBeenCalledTimes(1);
    });
  });
});
