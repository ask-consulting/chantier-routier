import AsyncStorage from '@react-native-async-storage/async-storage';
import { ExternalRole, MEASUREMENT_REASON_MAX, MeasurementStatus, Permission, SignatureMode, UserKind, type IMeasurementStatement, type IMyWorksite } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { PixelRatio } from 'react-native';
import { largeTextProblems } from '@/test/large-text';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks, router } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { isEngineer, reasonProblem } from './api';
import { StatementScreen } from './ui/statement-screen';
import { StatementsScreen } from './ui/statements-screen';
import { WorksiteScreen } from '@/features/worksites/ui/worksite-screen';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const LIST_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/measurement-statements`;
const ONE_URL = `${BASE}/measurement-statements/st-1`;
const ENGINEER = { kind: UserKind.EXTERNAL, externalRole: ExternalRole.ENGINEER };
const STAFF = { kind: UserKind.STAFF, externalRole: null };
const SIGNER = [Permission.WORKSITE_READ, Permission.MEASUREMENT_READ, Permission.MEASUREMENT_SIGN];

const statement = (over: Partial<IMeasurementStatement> = {}): IMeasurementStatement => ({
  id: 'st-1',
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
  number: 3,
  periodStart: '2026-11-01',
  periodEnd: '2026-11-30',
  status: MeasurementStatus.SUBMITTED,
  version: 4,
  createdByLabel: 'Amel B.',
  submittedAt: '2026-12-01T09:00:00.000Z',
  signedAt: null,
  signatureMode: null,
  signerName: null,
  signatureReason: null,
  recordedByLabel: null,
  returnReason: null,
  returnedByLabel: null,
  returnedByEngineer: false,
  lines: [
    { contractItemId: 'ci-1', number: '3.2', label: 'Grave bitume', unit: 'm²', quantity: 1250.5, note: null },
    { contractItemId: 'ci-2', number: '4.1', label: 'Bordures', unit: 'ml', quantity: -20, note: 'Reprise de la tranche 1' },
  ],
  ...over,
});

let api: MockAdapter;
let renewals: MockAdapter;
const me = (who: object) => api.onGet(`${BASE}/auth/me`).reply(200, { id: 'u1', firstName: 'Sami', lastName: 'T.', email: 'sami@b.tn', locale: null, ...who });
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  me(ENGINEER);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

let client: QueryClient;
async function open(ui: React.ReactElement, permissions: Permission[] = SIGNER, locale: string | null = null, kept?: QueryClient) {
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Ingénieur', permissions, allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] }] });
  client = kept ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          {ui}
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const posts = (end: string) => api.history.post.filter((call) => `${call.url}`.endsWith(end));
const keptText = async () => JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys())) + JSON.stringify([...mockStore.values()]);

describe('the statements, for the client’s engineer', () => {
  it('lists them, the one waiting for the engineer said so — and keeps nothing of them', async () => {
    api.onGet(LIST_URL).reply(200, [statement(), statement({ id: 'st-0', number: 2, status: MeasurementStatus.SIGNED })]);
    await open(<StatementsScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText('À viser')).toBeTruthy();
    expect(screen.getByText('Attachement n° 2')).toBeTruthy();
    expect(screen.getByText('Visé')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(/^Attachement n° 3,/));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/measurement', params: { id: 'st-1' } });
    // Neither the statements nor who the account is: kind and role are read online, not kept.
    expect(await keptText()).not.toMatch(/st-1|st-0|2026-11-30|Grave|external|engineer/);
  });

  it('is opened from the worksite with measurement:read — and not offered without it', async () => {
    const RN7: IMyWorksite = { id: '00000000-0000-4000-8000-0000000007a7', code: 'RN7', name: 'RN7 nord', client: null, plannedStartDate: null, plannedEndDate: null, health: 'ok', progress: 40, plannedProgress: 45, delayDays: 0, phases: [], nextSteps: [], memberCount: 6 };
    api.onGet(`${BASE}/my-worksites/00000000-0000-4000-8000-0000000007a7`).reply(200, RN7);
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />);
    await fireEvent.press(await screen.findByLabelText('Attachements'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/measurements', params: { worksite: '00000000-0000-4000-8000-0000000007a7' } });
    await screen.unmount();

    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, [Permission.WORKSITE_READ]);
    await screen.findByText('RN7 nord');
    await act(async () => new Promise((done) => setTimeout(done, 50)));
    expect(screen.queryByLabelText('Attachements')).toBeNull();
  });

  it('asks nothing without measurement:read', async () => {
    api.onGet(LIST_URL).reply(200, [statement()]);
    await open(<StatementsScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, [Permission.WORKSITE_READ]);
    expect(await screen.findByText('Vous ne pouvez pas lire les attachements de ce chantier.')).toBeTruthy();
    expect(api.history.get.filter((call) => `${call.url}`.endsWith('/measurement-statements'))).toHaveLength(0);
  });

  it('says offline that they are read online, and asks nothing', async () => {
    goOffline();
    api.onGet(LIST_URL).reply(200, [statement()]);
    await open(<StatementsScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText('Les attachements se lisent en ligne : ils ne sont jamais gardés sur le téléphone.')).toBeTruthy();
    expect(api.history.get.filter((call) => `${call.url}`.endsWith('/measurement-statements'))).toHaveLength(0);
  });

  it('shows what a statement keeps, item by item, in quantities — and signs it once confirmed, with the version read', async () => {
    api.onGet(ONE_URL).reply(200, statement());
    api.onPost(`${ONE_URL}/signature`).reply(200, statement({ status: MeasurementStatus.SIGNED, version: 5, signedAt: '2026-12-09T23:30:00.000Z', signatureMode: SignatureMode.EXTERNAL, signerName: 'Sami T.' }));
    await open(<StatementScreen id="st-1" />);
    expect(await screen.findByText('3.2 · \u2068Grave bitume\u2069')).toBeTruthy();
    expect(screen.getByText('\u20661250,5\u2069 m²')).toBeTruthy();
    expect(screen.getByText('\u2066-20\u2069 ml')).toBeTruthy();
    expect(screen.getByText('\u2068Reprise de la tranche 1\u2069')).toBeTruthy();
    await fireEvent.press(await screen.findByText('Viser'));
    // Nothing sent before the confirmation.
    expect(posts('/signature')).toHaveLength(0);
    expect(screen.getByText('Viser l’attachement n° 3 ? Une fois visé, il ne change plus.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Je vise'));
    // Signed on Tunis's clock: 00:30 there on the 10th.
    expect(await screen.findByText(/^Visé par \u2068Sami T\.\u2069, le .*10/)).toBeTruthy();
    expect(JSON.parse(posts('/signature')[0]!.data)).toEqual({ version: 4 });
    expect(screen.queryByText('Viser')).toBeNull();
  });

  it('refuses with a reason only, trimmed', async () => {
    api.onGet(ONE_URL).reply(200, statement());
    api.onPost(`${ONE_URL}/refusal`).reply(200, statement({ status: MeasurementStatus.DRAFT, version: 5, returnReason: 'Métré de la tranche 2 à revoir', returnedByLabel: 'Sami T.', returnedByEngineer: true }));
    await open(<StatementScreen id="st-1" />);
    await fireEvent.press(await screen.findByText('Refuser'));
    await fireEvent.press(screen.getByText('Envoyer le refus'));
    expect(posts('/refusal')).toHaveLength(0);
    await fireEvent.changeText(screen.getByLabelText('Pourquoi le refuser'), '  Métré de la tranche 2 à revoir  ');
    await fireEvent.press(screen.getByText('Envoyer le refus'));
    expect(await screen.findByText('Refusé par \u2068Sami T.\u2069 : \u2068Métré de la tranche 2 à revoir\u2069')).toBeTruthy();
    expect(JSON.parse(posts('/refusal')[0]!.data)).toEqual({ version: 4, reason: 'Métré de la tranche 2 à revoir' });
  });

  it('reads it again when it changed meanwhile, and says so', async () => {
    api.onGet(ONE_URL).replyOnce(200, statement()).onGet(ONE_URL).reply(200, statement({ version: 6, lines: [{ contractItemId: 'ci-1', number: '3.2', label: 'Grave bitume', unit: 'm²', quantity: 1100, note: null }] }));
    api.onPost(`${ONE_URL}/signature`).reply(409, { statusCode: 409, message: 'x' });
    await open(<StatementScreen id="st-1" />);
    await fireEvent.press(await screen.findByText('Viser'));
    await fireEvent.press(screen.getByText('Je vise'));
    expect(await screen.findByText('L’attachement a changé entre-temps : il est relu, vérifiez-le avant de décider.')).toBeTruthy();
    expect(await screen.findByText('\u20661100\u2069 m²')).toBeTruthy();
    // Deciding again sends the version now read.
    await fireEvent.press(screen.getByText('Viser'));
    await fireEvent.press(screen.getByText('Je vise'));
    await act(async () => new Promise((done) => setTimeout(done, 20)));
    expect(posts('/signature').map((call) => JSON.parse(call.data).version)).toEqual([4, 6]);
  });

  it('signs the version the person confirmed: read again meanwhile and changed, nothing goes without a new confirmation', async () => {
    api.onGet(ONE_URL).replyOnce(200, statement()).onGet(ONE_URL).reply(200, statement({ version: 5, lines: [{ contractItemId: 'ci-1', number: '3.2', label: 'Grave bitume', unit: 'm²', quantity: 900, note: null }] }));
    api.onPost(`${ONE_URL}/signature`).reply(200, statement({ status: MeasurementStatus.SIGNED, version: 6, signedAt: '2026-12-10T08:00:00.000Z', signatureMode: SignatureMode.EXTERNAL, signerName: 'Sami T.' }));
    await open(<StatementScreen id="st-1" />);
    await fireEvent.press(await screen.findByText('Viser'));
    expect(screen.getByText('Je vise')).toBeTruthy();
    // Back to the foreground, say: the statement is read again, resubmitted with other quantities.
    await act(async () => client.invalidateQueries());
    expect(await screen.findByText('\u2066900\u2069 m²')).toBeTruthy();
    expect(screen.queryByText('Je vise')).toBeNull();
    expect(posts('/signature')).toHaveLength(0);
    await fireEvent.press(screen.getByText('Viser'));
    await fireEvent.press(screen.getByText('Je vise'));
    await screen.findByText(/^Visé par /);
    expect(posts('/signature').map((call) => JSON.parse(call.data).version)).toEqual([5]);
  });

  describe('a sending with no answer: it may have been done', () => {
    const signedNow = (signerName: string) => statement({ status: MeasurementStatus.SIGNED, version: 5, signedAt: '2026-12-10T08:00:00.000Z', signatureMode: SignatureMode.EXTERNAL, signerName });
    const settle = () => act(async () => new Promise((done) => setTimeout(done, 20)));
    const signNow = async () => {
      await open(<StatementScreen id="st-1" />);
      await fireEvent.press(await screen.findByText('Viser'));
      await fireEvent.press(screen.getByText('Je vise'));
    };
    const refuseNow = async () => {
      await open(<StatementScreen id="st-1" />);
      await fireEvent.press(await screen.findByText('Refuser'));
      await fireEvent.changeText(screen.getByLabelText('Pourquoi le refuser'), 'Métré à revoir');
      await fireEvent.press(screen.getByText('Envoyer le refus'));
    };
    const offered = () => [screen.queryByText('Viser'), screen.queryByText('Refuser')].filter(Boolean).length;

    it('read again and signed: whose signature it is, and nothing said of a failure', async () => {
      api.onGet(ONE_URL).replyOnce(200, statement()).onGet(ONE_URL).reply(200, signedNow('Nadia K.'));
      api.onPost(`${ONE_URL}/signature`).timeout();
      await signNow();
      expect(await screen.findByText(/^Visé par \u2068Nadia K\.\u2069/)).toBeTruthy();
      expect(screen.queryByText(/Pas de réponse|rien n’a été enregistré|a changé/)).toBeNull();
      expect(offered()).toBe(0);
    });

    it.each([
      ['the network lost', (post: ReturnType<MockAdapter['onPost']>) => post.networkError()],
      ['a server error', (post: ReturnType<MockAdapter['onPost']>) => post.reply(502)],
      ['a timeout said by a relay', (post: ReturnType<MockAdapter['onPost']>) => post.reply(408)],
    ])('%s, read again and still waiting: nothing was recorded, and the buttons are back', async (_what, fail) => {
      api.onGet(ONE_URL).reply(200, statement());
      fail(api.onPost(`${ONE_URL}/signature`));
      await signNow();
      expect(await screen.findByText('L’attachement est relu : rien n’a été enregistré, il attend toujours votre décision.')).toBeTruthy();
      expect(offered()).toBe(2);
    });

    it('not read again yet: nothing to press but « Réessayer de lire », then decided again on what stands', async () => {
      api.onGet(ONE_URL).replyOnce(200, statement()).onGet(ONE_URL).networkErrorOnce().onGet(ONE_URL).reply(200, statement({ version: 6 }));
      api.onPost(`${ONE_URL}/signature`).timeout();
      await signNow();
      await settle();
      expect(screen.getByText('Pas de réponse : c’est peut-être fait. L’attachement doit être relu avant de décider.')).toBeTruthy();
      expect(offered()).toBe(0);
      await fireEvent.press(screen.getByText('Réessayer de lire'));
      expect(await screen.findByText('L’attachement a changé entre-temps : il est relu, vérifiez-le avant de décider.')).toBeTruthy();
      expect(screen.queryByText('Réessayer de lire')).toBeNull();
      expect(offered()).toBe(2);
      expect(posts('/signature')).toHaveLength(1);
    });

    it('while it is being read: no button', async () => {
      let answer: (value: [number, unknown]) => void = () => undefined;
      api.onGet(ONE_URL).replyOnce(200, statement()).onGet(ONE_URL).reply(() => new Promise((done) => (answer = done)));
      api.onPost(`${ONE_URL}/signature`).timeout();
      await signNow();
      await settle();
      expect(screen.getByText(/^Pas de réponse/)).toBeTruthy();
      expect(offered()).toBe(0);
      await act(async () => answer([200, statement()]));
      await settle();
      expect(offered()).toBe(2);
    });

    it('a reading given up before its answer: still no button, and it can be asked again', async () => {
      api.onGet(ONE_URL).replyOnce(200, statement()).onGet(ONE_URL).reply(() => new Promise(() => undefined));
      api.onPost(`${ONE_URL}/signature`).timeout();
      await signNow();
      await settle();
      await act(async () => client.cancelQueries());
      await settle();
      expect(screen.getByText('Réessayer de lire')).toBeTruthy();
      expect(offered()).toBe(0);
    });

    it('a refusal done: out of the engineer’s sight, said to wait no longer — never whose doing', async () => {
      api.onGet(ONE_URL).replyOnce(200, statement()).onGet(ONE_URL).reply(404);
      api.onPost(`${ONE_URL}/refusal`).timeout();
      await refuseNow();
      expect(await screen.findByText('Cet attachement n’attend plus votre visa.')).toBeTruthy();
      expect(offered()).toBe(0);
      expect(screen.queryByText(/Rien n’est parti|À viser/)).toBeNull();
    });

    it('the second sending of a refusal, answered 404: read again, never « rien n’est parti »', async () => {
      api.onGet(ONE_URL).replyOnce(200, statement()).onGet(ONE_URL).reply(404);
      api.onPost(`${ONE_URL}/refusal`).reply(404);
      await refuseNow();
      expect(await screen.findByText('Cet attachement n’attend plus votre visa.')).toBeTruthy();
      expect(screen.queryByText(/Rien n’est parti/)).toBeNull();
    });

    it('the reason typed is still there when nothing was recorded', async () => {
      api.onGet(ONE_URL).reply(200, statement());
      api.onPost(`${ONE_URL}/refusal`).networkError();
      await refuseNow();
      await screen.findByText(/rien n’a été enregistré/);
      await fireEvent.press(screen.getByText('Refuser'));
      expect(screen.getByLabelText('Pourquoi le refuser').props.value).toBe('Métré à revoir');
    });

    it('left and opened again: read before the buttons are offered, however recent the copy', async () => {
      client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
      let reads = 0;
      api.onGet(ONE_URL).reply(() => {
        reads += 1;
        return reads === 1 ? [200, statement()] : new Promise(() => undefined);
      });
      api.onPost(`${ONE_URL}/signature`).timeout();
      await open(<StatementScreen id="st-1" />, SIGNER, null, client);
      await fireEvent.press(await screen.findByText('Viser'));
      await fireEvent.press(screen.getByText('Je vise'));
      await settle();
      await screen.unmount();
      await open(<StatementScreen id="st-1" />, SIGNER, null, client);
      await settle();
      expect(reads).toBe(2);
      expect(screen.getByText('Attachement n° 3')).toBeTruthy();
      expect(offered()).toBe(0);
    });

    it('a later reading that failed closes the buttons — for the one who decides only', async () => {
      api.onGet(ONE_URL).replyOnce(200, statement()).onGet(ONE_URL).reply(500);
      await open(<StatementScreen id="st-1" />);
      await screen.findByText('Viser');
      await act(async () => client.invalidateQueries({ queryKey: ['measurements', 'one'] }));
      expect(await screen.findByText('L’attachement a peut-être changé : il doit être relu avant de décider.')).toBeTruthy();
      expect(offered()).toBe(0);
      expect(screen.getByText('Réessayer de lire')).toBeTruthy();
    });

    it.each([404, 500])('the company’s staff, a later reading failed (%s): nothing said of a decision', async (status) => {
      me(STAFF);
      api.onGet(ONE_URL).replyOnce(200, statement()).onGet(ONE_URL).reply(status);
      await open(<StatementScreen id="st-1" />);
      await screen.findByText('Soumis');
      await act(async () => client.invalidateQueries({ queryKey: ['measurements', 'one'] }));
      await settle();
      expect(screen.getByText('Soumis')).toBeTruthy();
      expect(screen.queryByText(/votre visa|avant de décider|Réessayer de lire/)).toBeNull();
    });

    it('the worksite’s list is read again too', async () => {
      api.onGet(ONE_URL).replyOnce(200, statement()).onGet(ONE_URL).reply(200, signedNow('Sami T.'));
      api.onPost(`${ONE_URL}/signature`).timeout();
      await open(<StatementScreen id="st-1" />);
      const list = ['measurements', 'list', 'u1', '00000000-0000-4000-8000-0000000007a7'];
      await screen.findByText('Viser');
      client.setQueryData(list, [statement()]);
      await fireEvent.press(screen.getByText('Viser'));
      await fireEvent.press(screen.getByText('Je vise'));
      await screen.findByText(/^Visé par /);
      await settle();
      expect(client.getQueryState(list)?.isInvalidated).toBe(true);
    });
  });

  it('sends once for two taps in the same frame', async () => {
    api.onGet(ONE_URL).reply(200, statement());
    api.onPost(`${ONE_URL}/signature`).reply(async () => {
      await new Promise((done) => setTimeout(done, 50));
      return [200, statement({ status: MeasurementStatus.SIGNED, version: 5, signedAt: '2026-12-10T08:00:00.000Z', signatureMode: SignatureMode.EXTERNAL, signerName: 'Sami T.' })];
    });
    await open(<StatementScreen id="st-1" />);
    await fireEvent.press(await screen.findByText('Viser'));
    // The pressable's own handler, twice in one act: no render between the two taps.
    const pressable = screen.getByText('Je vise').parent as unknown as { props: { onClick: (event: object) => void } };
    await act(async () => {
      pressable.props.onClick({ nativeEvent: {} });
      pressable.props.onClick({ nativeEvent: {} });
    });
    await screen.findByText(/^Visé par /);
    expect(posts('/signature')).toHaveLength(1);
  });

  it('takes the worksite from the statement, never from the link', async () => {
    // measurement:sign on 00000000-0000-4000-8000-0000000007a7 only; the statement is another worksite's.
    api.onGet(ONE_URL).reply(200, statement({ worksiteId: 'villa' }));
    await open(<StatementScreen id="st-1" />);
    expect(await screen.findByText('Soumis')).toBeTruthy();
    await act(async () => new Promise((done) => setTimeout(done, 50)));
    expect(screen.queryByText('Viser')).toBeNull();
  });

  it('refuses no reason the API would refuse: blank, a mark that turns text around, too long — and says why', async () => {
    expect(reasonProblem('   ')).toBe('empty');
    expect(reasonProblem('\u200F\u200F')).toBe('empty');
    expect(reasonProblem('Quantités \u202Eà revoir')).toBe('hidden');
    expect(reasonProblem('Ligne\u2028deux')).toBe('hidden');
    expect(reasonProblem('x'.repeat(MEASUREMENT_REASON_MAX + 1))).toBe('tooLong');
    expect(reasonProblem('Tranche 2 :\nmétré à revoir')).toBeNull();
    api.onGet(ONE_URL).reply(200, statement());
    await open(<StatementScreen id="st-1" />);
    await fireEvent.press(await screen.findByText('Refuser'));
    await fireEvent.changeText(screen.getByLabelText('Pourquoi le refuser'), 'Quantités \u202Eà revoir');
    expect(screen.getByText('Le motif contient un caractère invisible ou de mise en forme : retirez-le.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Envoyer le refus'));
    expect(posts('/refusal')).toHaveLength(0);
  });

  it('offers nothing to sign to the company’s staff, whatever their rights', async () => {
    me(STAFF);
    api.onGet(ONE_URL).reply(200, statement());
    await open(<StatementScreen id="st-1" />);
    expect(await screen.findByText('Soumis')).toBeTruthy();
    await act(async () => new Promise((done) => setTimeout(done, 50)));
    expect(screen.queryByText('Viser')).toBeNull();
    expect(screen.queryByText('Refuser')).toBeNull();
  });

  it('offers nothing to sign without measurement:sign on the worksite', async () => {
    api.onGet(ONE_URL).reply(200, statement());
    await open(<StatementScreen id="st-1" />, [Permission.WORKSITE_READ, Permission.MEASUREMENT_READ]);
    expect(await screen.findByText('Soumis')).toBeTruthy();
    await act(async () => new Promise((done) => setTimeout(done, 50)));
    expect(screen.queryByText('Viser')).toBeNull();
  });

  it('says a signature on paper as such', async () => {
    api.onGet(ONE_URL).reply(200, statement({ status: MeasurementStatus.SIGNED, signedAt: '2026-12-02T10:00:00.000Z', signatureMode: SignatureMode.OFFLINE, signerName: 'Karim J.' }));
    await open(<StatementScreen id="st-1" />);
    expect(await screen.findByText(/^Signé sur papier par \u2068Karim J\.\u2069, le /)).toBeTruthy();
    expect(screen.queryByText('Viser')).toBeNull();
  });

  it('speaks tounsi', async () => {
    api.onGet(ONE_URL).reply(200, statement());
    await open(<StatementScreen id="st-1" />, SIGNER, 'ar');
    expect(await screen.findByText('أتاشمون نومرو 3')).toBeTruthy();
    expect(await screen.findByText('يستنّى الفيزا متاعك')).toBeTruthy();
    expect(screen.getByText('فيزي')).toBeTruthy();
  });

  it('knows the engineer by the account’s kind and role — never another outside party', () => {
    expect(isEngineer(ENGINEER)).toBe(true);
    expect(isEngineer(STAFF)).toBe(false);
    expect(isEngineer({ kind: UserKind.EXTERNAL, externalRole: ExternalRole.OWNER })).toBe(false);
    expect(isEngineer(undefined)).toBe(false);
    // The kind checked too, as on the web: a role alone, on a staff account, is not enough.
    expect(isEngineer({ kind: UserKind.STAFF, externalRole: ExternalRole.ENGINEER })).toBe(false);
  });
});

describe('a statement, with a larger text (fontScale 1.3 and 2)', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([1.3, 2])('at %s: nothing cut, nothing held small, every target 44 pt — the lines, the signature', async (scale) => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(scale);
    api.onGet(ONE_URL).reply(200, statement());
    await open(<StatementScreen id="st-1" />);
    await screen.findByText('3.2 · \u2068Grave bitume\u2069');
    expect(largeTextProblems()).toEqual([]);
    await fireEvent.press(await screen.findByText('Viser'));
    expect(largeTextProblems()).toEqual([]);
  });
});
