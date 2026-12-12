import AsyncStorage from '@react-native-async-storage/async-storage';
import { HseEventKind, HseSeverity, Permission, type IHseEvent } from '@chantia/shared';
import { QueryClient, QueryClientProvider, type DefaultOptions } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider } from '@/features/session/session-provider';
import { MY_ACCESS_KEY } from '@/features/session/use-permission';
import { queryClient } from '@/shared/api/query-client';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { EventsScreen } from './ui/events-screen';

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
/** The same, as its author reads it without `hse:read`: no victim, no photo, no reason. */
const authorView: IHseEvent = { ...full, victims: null, photos: null, corrections: [{ ...full.corrections[0]!, reason: null, byLabel: null }] };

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
async function open(options: DefaultOptions = { queries: { retry: false } }) {
  client = new QueryClient({ defaultOptions: options });
  return render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <I18nProvider accountLocale="fr" known>
          <EventsScreen worksiteId={WS} />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const unfold = async () => fireEvent.press(await screen.findByText('Accident'));

describe('the worksite’s safety reports, read (docs/36 §5)', () => {
  it('under hse:read: the hurt named, isolated; the photos counted; why it was corrected', async () => {
    const view = await open();
    await unfold();
    expect(screen.getByText('Blessés : \u2068Hedi Jaziri\u2069')).toBeTruthy();
    expect(screen.getByText('2 photos')).toBeTruthy();
    expect(screen.getByText(/Corrigée le .* — motif : \u2068Mauvais PK\u2069/)).toBeTruthy();
    expect(screen.getByText('Suites faites : 1 sur 1')).toBeTruthy();
    expect(screen.getByText(/Déclarée par \u2068Amel Ben Salah\u2069/)).toBeTruthy();
    await view.unmount();
  });

  it('without hse:read: no name, no photo, no reason — each said « réservé », never left blank nor guessed', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_REPORT]));
    api.onGet(URL).reply(200, [authorView]);
    const view = await open();
    expect(await screen.findByText('Vous voyez les déclarations que vous avez faites vous-même.')).toBeTruthy();
    await unfold();
    expect(screen.getByText('Blessés : réservé')).toBeTruthy();
    expect(screen.getByText('2 photos — réservées')).toBeTruthy();
    expect(screen.getByText(/Corrigée le .* — motif : réservé$/)).toBeTruthy();
    expect(screen.queryByText(/Hedi|Mauvais PK/)).toBeNull();
    await view.unmount();
  });

  it('closed with no action: said, and why — « réservé » without hse:read', async () => {
    const closing = { at: '2026-12-10T12:00:00.000Z', byLabel: null, reason: null };
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_REPORT]));
    api.onGet(URL).reply(200, [{ ...authorView, closing, actions: [], state: 'closed' }]);
    const view = await open();
    await unfold();
    expect(screen.getByText(/Close sans suite le .* — motif : réservé$/)).toBeTruthy();
    expect(screen.getByText('Close')).toBeTruthy();
    await view.unmount();
  });

  it('a severity this phone does not know: no badge, the report still shown', async () => {
    api.onGet(URL).reply(200, [{ ...full, severity: 'fatal' }]);
    const view = await open();
    expect(await screen.findByText('Accident')).toBeTruthy();
    expect(screen.queryByText(/fatal|hse\.severity/)).toBeNull();
    await view.unmount();
  });

  it('two corrections at the same instant: both shown', async () => {
    const twice = [full.corrections[0]!, { ...full.corrections[0]!, reason: 'Mauvaise heure' }];
    api.onGet(URL).reply(200, [{ ...full, corrections: twice }]);
    // Same keys still render both, with a warning: the warning is the failure.
    const warned = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const view = await open();
    await unfold();
    expect(warned.mock.calls.flat().join(' ')).not.toMatch(/same key/);
    warned.mockRestore();
    expect(screen.getByText(/motif : \u2068Mauvais PK\u2069/)).toBeTruthy();
    expect(screen.getByText(/motif : \u2068Mauvaise heure\u2069/)).toBeTruthy();
    await view.unmount();
  });

  it('the actions decided, read only: what, who by name, for when, done or not', async () => {
    const actions = [
      { id: 'a1', text: 'Gants neufs', dueOn: '2026-12-15', ownerLabel: 'Karim Chef', doneAt: null, doneByLabel: null },
      { id: 'a2', text: 'Balisage de la fouille', dueOn: null, ownerLabel: null, doneAt: '2026-12-10T11:00:00.000Z', doneByLabel: 'Sami Gharbi' },
      { id: 'a3', text: null, dueOn: null, ownerLabel: null, doneAt: null, doneByLabel: null },
    ];
    api.onGet(URL).reply(200, [{ ...full, actions }]);
    const view = await open();
    await unfold();
    expect(screen.getByText('Suites faites : 1 sur 3')).toBeTruthy();
    expect(screen.getByText('Gants neufs')).toBeTruthy();
    expect(screen.getByText('Qui s’en charge : \u2068Karim Chef\u2069')).toBeTruthy();
    expect(screen.getByText(/^Pour le .*15/)).toBeTruthy();
    expect(screen.getAllByText('À faire')).toHaveLength(2);
    expect(screen.getByText('Faite')).toBeTruthy();
    expect(screen.getByText(/^Faite par \u2068Sami Gharbi\u2069, le /)).toBeTruthy();
    // No text on a report still whole: withheld, not anonymised.
    expect(screen.getByText('Vous n’avez pas le droit de lire ce texte.')).toBeTruthy();
    expect(screen.queryByText(/durée de conservation/)).toBeNull();
    // No owner: nothing said in its place — one owner line for three actions.
    expect(screen.getAllByText(/^Qui s’en charge/)).toHaveLength(1);
    await view.unmount();
  });

  it('an action with no text: the right named to its author, the anonymisation said once the report itself is emptied', async () => {
    const emptied = { ...full, description: null, place: null, immediateActions: null, victims: [], photos: [], photoCount: 0, actions: [{ ...full.actions[0]!, text: null }] };
    api.onGet(URL).reply(200, [emptied]);
    const view = await open();
    await unfold();
    expect(screen.getAllByText('Le détail a été retiré à la fin de la durée de conservation.')).toHaveLength(2);
    expect(screen.queryByText(/pas le droit de lire/)).toBeNull();
    await view.unmount();
  });

  describe('an action withdrawn, decided by mistake (docs/36 §2.3)', () => {
    const mistaken = { id: 'w1', text: 'Fermer la route', dueOn: null, ownerLabel: null, doneAt: null, doneByLabel: null, withdrawn: { at: '2026-12-11T09:00:00.000Z', byLabel: 'Karim Chef', reason: 'Mauvais accident' } };

    it('stays readable, with when and why, and counts no more', async () => {
      api.onGet(URL).reply(200, [{ ...full, actions: [full.actions[0]!, mistaken], state: 'closed' }]);
      const view = await open();
      await unfold();
      expect(screen.getByText('Fermer la route')).toBeTruthy();
      expect(screen.getByText('Retirée')).toBeTruthy();
      expect(screen.getByText(/^Retirée le .* — motif : \u2068Mauvais accident\u2069$/)).toBeTruthy();
      expect(screen.getByText('Suites faites : 1 sur 1')).toBeTruthy();
      expect(screen.queryByText('À faire')).toBeNull();
      await view.unmount();
    });

    it('its why withheld without hse:read', async () => {
      api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_REPORT]));
      api.onGet(URL).reply(200, [{ ...authorView, actions: [{ ...mistaken, text: null, withdrawn: { ...mistaken.withdrawn, reason: null } }] }]);
      const view = await open();
      await unfold();
      expect(screen.getByText(/^Retirée le .* — motif : réservé$/)).toBeTruthy();
      // Nothing left to do: nobody to tell.
      expect(screen.queryByText(/^Une suite est faite/)).toBeNull();
      await view.unmount();
    });

    it('all withdrawn: as if none — no count, « À suivre » again, and the closing as it was', async () => {
      api.onGet(URL).reply(200, [{ ...full, actions: [mistaken] }]);
      const view = await open();
      await unfold();
      expect(screen.queryByText(/^Suites faites/)).toBeNull();
      expect(screen.getByText('À suivre')).toBeTruthy();
      await view.unmount();
      api.onGet(URL).reply(200, [{ ...full, actions: [mistaken], state: 'closed', closing: { at: '2026-12-10T12:00:00.000Z', byLabel: null, reason: 'Rien à faire' } }]);
      const again = await open();
      await unfold();
      expect(screen.getByText(/^Close sans suite le .* — motif : \u2068Rien à faire\u2069$/)).toBeTruthy();
      await again.unmount();
    });
  });

  it('closed, then an action added: never « close sans suite », the why of then still said', async () => {
    const closing = { at: '2026-12-10T12:00:00.000Z', byLabel: null, reason: 'Rien à faire' };
    api.onGet(URL).reply(200, [{ ...full, closing, actions: [{ ...full.actions[0]!, doneAt: null }] }]);
    const view = await open();
    expect(await screen.findByText('Suites en cours')).toBeTruthy();
    await unfold();
    expect(screen.getByText(/^Close le .*, puis rouverte par une suite ajoutée — motif : \u2068Rien à faire\u2069$/)).toBeTruthy();
    expect(screen.queryByText(/Close sans suite/)).toBeNull();
    await view.unmount();
  });

  it.each([
    ['who cannot mark it done is told whom to tell', [Permission.HSE_READ], true, {}],
    ['not who can', [Permission.HSE_READ, Permission.HSE_MANAGE], false, {}],
    ['nor on a cancelled report', [Permission.HSE_READ], false, { cancelled: { at: '2026-12-11T09:00:00.000Z', byLabel: null, reason: 'Doublon' } }],
  ])('an action left to do: %s', async (_case, permissions, told, more) => {
    api.onGet(`${BASE}/me/access`).reply(200, access(permissions));
    api.onGet(URL).reply(200, [{ ...full, ...more, actions: [{ ...full.actions[0]!, doneAt: null }] }]);
    const view = await open();
    await unfold();
    expect(screen.queryAllByText('Une suite est faite ? Dites-le à la personne qui gère les accidents du chantier : elle seule peut la marquer.')).toHaveLength(told ? 1 : 0);
    await view.unmount();
  });

  it('hse:manage without hse:read (a profile from before the rule): neither corrected nor cancelled here', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_REPORT, Permission.HSE_MANAGE]));
    api.onGet(URL).reply(200, [{ ...full, actions: [] }]);
    const view = await open();
    await unfold();
    expect(screen.queryByText('Annuler la déclaration')).toBeNull();
    expect(screen.queryByText('Corriger la déclaration')).toBeNull();
    await view.unmount();
  });

  it('a kind this phone does not know: skipped, never a raw code', async () => {
    api.onGet(URL).reply(200, [{ ...full, id: 'x', kind: 'fire' }, { ...full, id: 'e2', kind: HseEventKind.NEAR_MISS, victims: null, severity: null }]);
    const view = await open();
    expect(await screen.findByText('Presqu’accident')).toBeTruthy();
    expect(screen.queryByText('Accident')).toBeNull();
    expect(screen.queryByText(/fire/)).toBeNull();
    await view.unmount();
  });

  it('nothing read is kept on the phone', async () => {
    const view = await open();
    await unfold();
    expect(screen.getByText(full.description!)).toBeTruthy();
    const raw = JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));
    expect(raw).not.toMatch(/Coupure|Hedi|PK 2\+300|hse-events|"e1"/);
    await view.unmount();
  });

  it('neither hse:read nor hse:report on the worksite: said, and nothing asked of the API', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.WORKSITE_READ]));
    const view = await open();
    expect(await screen.findByText('Vous ne pouvez pas lire les déclarations de ce chantier.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.history.get.filter((request) => request.url?.endsWith('/hse-events'))).toEqual([]);
    await view.unmount();
  });

  it('offline: nothing shown but that it reads online only', async () => {
    api.onGet(URL).networkError();
    const view = await open();
    expect(await screen.findByText(/Elles se lisent en ligne seulement/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Accident')).toBeNull());
    await view.unmount();
  });
});

describe('cancelling a report, under hse:manage (docs/36 §5)', () => {
  const CANCEL = `${URL}/e1/cancel`;
  const manager = () => api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_READ, Permission.HSE_MANAGE]));

  it('without hse:manage: no way to cancel', async () => {
    const view = await open();
    await unfold();
    expect(screen.queryByText('Annuler la déclaration')).toBeNull();
    await view.unmount();
  });

  it('hse:manage on another worksite only: no way to cancel here', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, {
      accesses: [
        { profileId: 'p1', profileName: 'Chef', permissions: [Permission.HSE_READ], allWorksites: false, worksiteIds: [WS] },
        { profileId: 'p2', profileName: 'HSE', permissions: [Permission.HSE_MANAGE], allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-00000000a002'] },
      ],
    });
    const view = await open();
    await unfold();
    expect(screen.getByText(full.description!)).toBeTruthy();
    expect(screen.queryByText('Annuler la déclaration')).toBeNull();
    await view.unmount();
  });

  it('a report already cancelled: no way to cancel it again', async () => {
    manager();
    api.onGet(URL).reply(200, [{ ...full, cancelled: { at: '2026-12-10T12:00:00.000Z', byLabel: 'Karim Chef', reason: 'Doublon' } }]);
    const view = await open();
    await unfold();
    expect(screen.getByText(/Annulée le/)).toBeTruthy();
    expect(screen.queryByText('Annuler la déclaration')).toBeNull();
    await view.unmount();
  });

  it('refused: the rights are read again, and what was typed leaves the memory with the form', async () => {
    manager();
    api.onPost(CANCEL).reply(() => {
      api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_READ]));
      return [403, {}];
    });
    const view = await open();
    await unfold();
    await fireEvent.press(screen.getByText('Annuler la déclaration'));
    await fireEvent.changeText(screen.getByLabelText('Pourquoi l’annuler'), 'Doublon de la veille');
    await fireEvent.press(screen.getAllByText('Annuler la déclaration').at(-1)!);
    await waitFor(() => expect(screen.queryByLabelText('Pourquoi l’annuler')).toBeNull());
    await waitFor(() => expect(client.getMutationCache().getAll()).toEqual([]));
    await view.unmount();
  });

  it('says why first: nothing sent without a reason', async () => {
    manager();
    const view = await open();
    await unfold();
    await fireEvent.press(screen.getByText('Annuler la déclaration'));
    await fireEvent.changeText(screen.getByLabelText('Pourquoi l’annuler'), '   ');
    await fireEvent.press(screen.getAllByText('Annuler la déclaration').at(-1)!);
    expect(await screen.findByText('Dites pourquoi.')).toBeTruthy();
    expect(api.history.post).toEqual([]);
    await view.unmount();
  });

  it('sends the reason, trimmed, then reads the list again', async () => {
    manager();
    api.onPost(CANCEL).reply(204);
    const view = await open();
    await unfold();
    await fireEvent.press(screen.getByText('Annuler la déclaration'));
    await fireEvent.changeText(screen.getByLabelText('Pourquoi l’annuler'), '  Doublon  ');
    api.onGet(URL).reply(200, [{ ...full, cancelled: { at: '2026-12-10T12:00:00.000Z', byLabel: 'Amel Ben Salah', reason: 'Doublon' } }]);
    await fireEvent.press(screen.getAllByText('Annuler la déclaration').at(-1)!);
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    expect(JSON.parse(api.history.post[0]!.data as string)).toEqual({ reason: 'Doublon' });
    expect(await screen.findByText(/Annulée le .*\u2068Doublon\u2069/)).toBeTruthy();
    expect(screen.queryByText('Annuler la déclaration')).toBeNull();
    await view.unmount();
  });

  it('no answer: said it may be done; nothing waits on the phone', async () => {
    manager();
    api.onPost(CANCEL).networkError();
    const view = await open();
    await unfold();
    await fireEvent.press(screen.getByText('Annuler la déclaration'));
    await fireEvent.changeText(screen.getByLabelText('Pourquoi l’annuler'), 'Doublon');
    await fireEvent.press(screen.getAllByText('Annuler la déclaration').at(-1)!);
    expect(await screen.findByText('Pas de réponse : c’est peut-être fait. La liste est relue : vérifiez avant de recommencer.')).toBeTruthy();
    const raw = JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));
    expect(raw).not.toMatch(/Doublon|cancel/);
    await view.unmount();
  });

  it('cancelled by another in between (409): said it changed, and the list read again shows it cancelled', async () => {
    manager();
    api.onPost(CANCEL).reply(409, { statusCode: 409, message: 'stale', errors: [{ field: 'updatedAt', code: 'form.errors.stale', message: 'stale' }] });
    const view = await open();
    await unfold();
    await fireEvent.press(screen.getByText('Annuler la déclaration'));
    await fireEvent.changeText(screen.getByLabelText('Pourquoi l’annuler'), 'Doublon');
    api.onGet(URL).reply(200, [{ ...full, cancelled: { at: '2026-12-10T12:00:00.000Z', byLabel: 'Karim Chef', reason: 'Saisie en double' } }]);
    await fireEvent.press(screen.getAllByText('Annuler la déclaration').at(-1)!);
    expect(await screen.findByText(/Annulée le .*Saisie en double/)).toBeTruthy();
    await view.unmount();
  });

  it.each([
    ['cancelNeedsReason', 'Dites pourquoi.'],
    ['reasonTooLong', 'Trop long.'],
  ])('%s from the API: its own words, as the web', async (code, said) => {
    manager();
    api.onPost(CANCEL).reply(400, { statusCode: 400, message: 'bad', errors: [{ field: 'reason', code: `hse.errors.${code}`, message: 'bad' }] });
    const view = await open();
    await unfold();
    await fireEvent.press(screen.getByText('Annuler la déclaration'));
    await fireEvent.changeText(screen.getByLabelText('Pourquoi l’annuler'), 'Doublon');
    await fireEvent.press(screen.getAllByText('Annuler la déclaration').at(-1)!);
    expect(await screen.findByText(said)).toBeTruthy();
    await view.unmount();
  });

  it('refused by the API: said, the report not shown cancelled', async () => {
    manager();
    api.onPost(CANCEL).reply(404, { statusCode: 404, message: 'none' });
    const view = await open();
    await unfold();
    await fireEvent.press(screen.getByText('Annuler la déclaration'));
    await fireEvent.changeText(screen.getByLabelText('Pourquoi l’annuler'), 'Doublon');
    await fireEvent.press(screen.getAllByText('Annuler la déclaration').at(-1)!);
    expect(await screen.findByText('L’annulation n’a pas abouti. Réessayez.')).toBeTruthy();
    expect(screen.queryByText(/Annulée le/)).toBeNull();
    await view.unmount();
  });

  it('« Garder la déclaration » closes the form, nothing sent', async () => {
    manager();
    const view = await open();
    await unfold();
    await fireEvent.press(screen.getByText('Annuler la déclaration'));
    await fireEvent.press(screen.getByText('Garder la déclaration'));
    expect(screen.queryByLabelText('Pourquoi l’annuler')).toBeNull();
    expect(api.history.post).toEqual([]);
    await view.unmount();
  });
});

describe('a report’s photos, opened (HSE-3)', () => {
  const PHOTO = `${URL}/e1/photos/f2`;
  const SIGNED = 'https://store.test/f2?sig=secret';
  const link = (ms: number, url = SIGNED) => ({ id: 'f2', url, expiresAt: new Date(Date.now() + ms).toISOString() });
  const asked = () => api.history.get.filter((call) => call.url?.includes('/photos/')).map((call) => call.url);

  it('a link asked for on the press only, of that photo — kept neither in the query cache, nor on the phone, nor by the image layer', async () => {
    api.onGet(PHOTO).reply(200, link(300_000));
    const view = await open();
    await unfold();
    expect(screen.getByText('Ouvrir la photo 1')).toBeTruthy();
    expect(asked()).toEqual([]);
    await fireEvent.press(screen.getByText('Ouvrir la photo 2'));
    const image = await screen.findByLabelText('Photo 2');
    expect(JSON.stringify(image.props.source)).toContain(SIGNED);
    expect(image.props.cachePolicy).toBe('none');
    expect(asked()).toHaveLength(1);
    expect(asked()[0]).toContain('/hse-events/e1/photos/f2');
    const cached = [...client.getQueryCache().getAll(), ...client.getMutationCache().getAll()].map((one) => one.state);
    expect(JSON.stringify(cached)).not.toContain('sig=secret');
    expect(JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()))).not.toContain('sig=secret');
    // Folded then unfolded: nothing was held, it is asked again.
    await unfold();
    await unfold();
    expect(screen.queryByLabelText('Photo 2')).toBeNull();
    await fireEvent.press(screen.getByText('Ouvrir la photo 2'));
    await screen.findByLabelText('Photo 2');
    expect(asked()).toHaveLength(2);
    await view.unmount();
  });

  it('past its expiry the link goes; opened again, a new one is asked for and shown', async () => {
    api.onGet(PHOTO).replyOnce(() => [200, link(150)]).onGet(PHOTO).reply(() => [200, link(300_000, 'https://store.test/f2?sig=second')]);
    const view = await open();
    await unfold();
    await fireEvent.press(screen.getByText('Ouvrir la photo 2'));
    await screen.findByLabelText('Photo 2');
    await fireEvent.press(await screen.findByText('Ouvrir la photo 2'));
    const image = await screen.findByLabelText('Photo 2');
    expect(JSON.stringify(image.props.source)).toContain('sig=second');
    expect(asked()).toHaveLength(2);
    await view.unmount();
  });

  it('not found said alike, whatever the reason; any other failure, an expired link or an unreadable image, offered again', async () => {
    api.onGet(PHOTO).reply(404, { statusCode: 404, message: 'x' });
    api.onGet(`${URL}/e1/photos/f1`).replyOnce(500).onGet(`${URL}/e1/photos/f1`).replyOnce(200, link(-1000)).onGet(`${URL}/e1/photos/f1`).reply(() => [200, link(300_000)]);
    const view = await open();
    await unfold();
    await fireEvent.press(screen.getByText('Ouvrir la photo 2'));
    expect(await screen.findByText('Photo 2 introuvable')).toBeTruthy();
    await fireEvent.press(screen.getByText('Ouvrir la photo 1'));
    await fireEvent.press(await screen.findByText('Photo 1 indisponible, réessayer'));
    await waitFor(() => expect(asked()).toHaveLength(3));
    await fireEvent.press(await screen.findByText('Photo 1 indisponible, réessayer'));
    const image = await screen.findByLabelText('Photo 1');
    await fireEvent(image, 'error', { nativeEvent: { error: 'x' } });
    expect(await screen.findByText('Photo 1 indisponible, réessayer')).toBeTruthy();
    await view.unmount();
  });

  it('without hse:read: counted, none to open — even from a list that still holds their ids', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, access([Permission.HSE_REPORT]));
    const view = await open();
    await unfold();
    expect(screen.getByText('2 photos')).toBeTruthy();
    expect(screen.queryByText(/^Ouvrir la photo/)).toBeNull();
    await view.unmount();
  });
});

describe('rights read again while the reports are open', () => {
  const rightsAre = async (permissions: Permission[]) => {
    api.onGet(`${BASE}/me/access`).reply(200, access(permissions));
    await act(async () => void (await client.invalidateQueries({ queryKey: MY_ACCESS_KEY })));
  };
  const held = () => client.getQueryCache().findAll({ queryKey: ['hse'] }).map((query) => query.state.data).filter((data) => data !== undefined);

  it('none left: the screen closes, what was read leaves the memory', async () => {
    const view = await open();
    await screen.findByText('Accident');
    await rightsAre([Permission.WORKSITE_READ]);
    expect(await screen.findByText('Vous ne pouvez pas lire les déclarations de ce chantier.')).toBeTruthy();
    expect(screen.queryByText('Accident')).toBeNull();
    expect(held()).toEqual([]);
    await view.unmount();
  });

  it('hse:read alone taken away: the others’ reports leave at once, one’s own are read', async () => {
    const view = await open();
    await screen.findByText('Accident');
    api.onGet(URL).reply(200, []);
    await rightsAre([Permission.HSE_REPORT]);
    await waitFor(() => expect(held()).toEqual([[]]));
    expect(screen.queryByText('Accident')).toBeNull();
    await view.unmount();
  });

  it('hse:read taken away, a photo open: it goes too', async () => {
    api.onGet(`${URL}/e1/photos/f2`).reply(200, { id: 'f2', url: 'https://store.test/f2', expiresAt: new Date(Date.now() + 300_000).toISOString() });
    const view = await open();
    await unfold();
    await fireEvent.press(screen.getByText('Ouvrir la photo 2'));
    await screen.findByLabelText('Photo 2');
    // Still its own to read, its photos no more.
    await rightsAre([Permission.HSE_REPORT]);
    await waitFor(() => expect(screen.queryByLabelText('Photo 2')).toBeNull());
    await view.unmount();
  });

  it('under the app’s own rule, read again and refused: asked once, and left at once, what was read never comes back', async () => {
    const view = await open(queryClient.getDefaultOptions());
    await screen.findByText('Accident');
    api.onGet(URL).reply(403, {});
    const asked = () => api.history.get.filter((call) => call.url?.endsWith('/hse-events')).length;
    const before = asked();
    await act(async () => void client.invalidateQueries({ queryKey: ['hse'] }));
    await waitFor(() => expect(asked()).toBe(before + 1));
    await waitFor(() => expect(held()).toEqual([]));
    await view.unmount();
    expect(held()).toEqual([]);
    expect(asked()).toBe(before + 1);
    client.clear();
  });

  it('read again and refused: the reports go, the rights are read again', async () => {
    const view = await open();
    await screen.findByText('Accident');
    api.onGet(URL).reply(403, {});
    const rights = () => api.history.get.filter((call) => call.url?.endsWith('/me/access')).length;
    const before = rights();
    await act(async () => void (await client.invalidateQueries({ queryKey: ['hse'] })));
    await waitFor(() => expect(screen.queryByText('Accident')).toBeNull());
    await waitFor(() => expect(rights()).toBe(before + 1));
    expect(held()).toEqual([]);
    await view.unmount();
  });
});
