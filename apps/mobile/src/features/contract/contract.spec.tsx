import AsyncStorage from '@react-native-async-storage/async-storage';
import { dt } from '@/test/money';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import MockAdapter from 'axios-mock-adapter';
import { Permission, type IMyWorksite, type IWorksiteContract, type IWorksiteContractAmounts, type ILinearLayer, type ILinearView } from '@chantia/shared';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { SessionProvider } from '@/features/session/session-provider';
import { MY_ACCESS_KEY } from '@/features/session/use-permission';
import { sessionEnded, sessionSwitched } from '@/features/session/session-ends';
import { formatDay } from '@/features/journal/model/day';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { keep, reopen } from '@/shared/offline/device-store';
import { dayOf } from '@/shared/lib/site-day';
import { resetMocks, router } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { WorksiteScreen } from '@/features/worksites/ui/worksite-screen';
import { factsOf, isKeptFacts } from './model/facts';
import { stretchOnLine } from './model/linear';
import { ContractScreen } from './ui/contract-screen';
import { contractKeys } from './queries';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const SHEET_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/contract`;
const RN7: IMyWorksite = {
  id: '00000000-0000-4000-8000-0000000007a7',
  code: 'RN7',
  name: 'RN7 nord',
  client: 'Ministère de l’Équipement',
  plannedStartDate: '2026-10-01',
  plannedEndDate: '2027-03-31',
  health: 'ok',
  progress: 40,
  plannedProgress: 45,
  delayDays: 0,
  phases: [],
  nextSteps: [],
  memberCount: 6,
};
const sheet = (over: Partial<IWorksiteContract> = {}): IWorksiteContract => ({
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
  label: 'Marché RN7',
  tenderNumber: 'AO 03/2027',
  lot: 'Lot 2',
  durationDays: 30,
  orderToStartDate: '2027-01-01',
  // Never shown as read: the last day is shared's, from the order to start and the time.
  contractualEndDate: '1999-12-31',
  vatPermille: 190,
  retentionPermille: 100,
  performanceBondPermille: 25,
  penaltyPerDayDivisor: 2000,
  penaltyCapPermille: 50,
  warrantyMonths: 12,
  priceRevision: false,
  sources: { label: { fileId: 'dao-file-1', page: 4, unit: 'page' } },
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...over,
});
const READER = [Permission.WORKSITE_READ, Permission.CONTRACT_READ];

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
  api.onGet(`${BASE}/auth/me`).reply(200, { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null });
  api.onGet(`${BASE}/my-worksites/00000000-0000-4000-8000-0000000007a7`).reply(200, RN7);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

const grantOf = (permissions: Permission[], worksiteIds: string[]) => ({ accesses: [{ profileId: 'p1', profileName: 'Profil', permissions, allWorksites: false, worksiteIds }] });

let queries: QueryClient;
/** `access`: how the account's rights are answered — at once by default. */
async function open(
  ui: React.ReactElement,
  permissions: Permission[] = READER,
  locale: string | null = null,
  worksiteIds = ['00000000-0000-4000-8000-0000000007a7'],
  access: () => Promise<[number, unknown]> = async () => [200, grantOf(permissions, worksiteIds)],
) {
  api.onGet(`${BASE}/me/access`).reply(access);
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          {ui}
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const sheetGets = () => api.history.get.filter((call) => `${BASE}${call.url}` === SHEET_URL || call.url === SHEET_URL).length;
const keptText = async () => JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));
/** The sheet's copy alone, as stored. */
const keptSheet = async () => (await AsyncStorage.getItem('chantia.device.u1.contract.facts.00000000-0000-4000-8000-0000000007a7')) ?? '';
const fact = (field: string, said: string) => screen.getByText(said, { exact: true }) && screen.getByText(field);

describe('the market sheet, read only (docs/28)', () => {
  it('says its facts as the web does — the last day worked out by shared — and keeps only them', async () => {
    api.onGet(SHEET_URL).reply(200, sheet());
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText('Marché RN7')).toBeTruthy();
    expect(await screen.findByText('Ministère de l’Équipement')).toBeTruthy();
    fact('Numéro de l’appel d’offres', 'AO 03/2027');
    fact('Délai d’exécution', '30 jours');
    fact('Ordre de service de commencer', formatDay('2027-01-01', 'fr'));
    // 30 days from 2027-01-01 end on 2027-01-30: never the date read.
    fact('Fin contractuelle', formatDay('2027-01-30', 'fr'));
    expect(screen.queryByText(formatDay('1999-12-31', 'fr'))).toBeNull();
    fact('TVA', '19 %');
    fact('Caution définitive', '2,5 %');
    // As stored: one part in 2000 of the amount, never turned into a percentage.
    fact('Pénalité de retard', '1/2\u202f000 du montant par jour');
    fact('Délai de garantie', '12 mois');
    fact('Révision des prix', 'Prix fermes');

    const kept = await keptSheet();
    expect(kept).toContain('AO 03/2027');
    expect(kept).not.toMatch(/(?<!\d)(?:1999)(?!\d)|sources|dao-file-1|updatedAt|contractualEndDate|worksiteId/);
    // Nothing kept under no account while the session was being read.
    expect(await keptText()).not.toContain('chantia.device..');
  });

  it('says a fact not given, and the order to start not yet given — without a last day', async () => {
    api.onGet(SHEET_URL).reply(200, sheet({ tenderNumber: null, orderToStartDate: null, contractualEndDate: null, priceRevision: null }));
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    await screen.findByText('Marché RN7');
    fact('Ordre de service de commencer', 'Pas encore donné');
    expect(screen.getAllByText('Non renseigné')).toHaveLength(3);
  });

  it('says there is no sheet yet — online, then offline from the copy kept', async () => {
    api.onGet(SHEET_URL).reply(200, null);
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText('Pas encore de fiche du marché pour ce chantier.')).toBeTruthy();
    await screen.unmount();

    goOffline();
    api.onGet(SHEET_URL).networkError();
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText('Pas encore de fiche du marché pour ce chantier.')).toBeTruthy();
    expect(screen.getByText(/^Hors réseau : fiche lue à \d\d:\d\d\.$/)).toBeTruthy();
  });

  it('shows the copy kept offline with the day it was read', async () => {
    const yesterday = Date.now() - 86_400_000;
    await keep('u1', 'contract.facts.00000000-0000-4000-8000-0000000007a7', factsOf(sheet()), yesterday);
    goOffline();
    api.onGet(SHEET_URL).networkError();
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText('Marché RN7')).toBeTruthy();
    expect(screen.getByText(new RegExp(`^Hors réseau : fiche lue le ${formatDay(dayOf(new Date(yesterday), 0), 'fr')} à \\d\\d:\\d\\d\\.$`))).toBeTruthy();
  });

  it('is gone from the phone when the account signs out, or moves to another company', async () => {
    api.onGet(SHEET_URL).reply(200, sheet());
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    await screen.findByText('Marché RN7');
    expect(await keptSheet()).toContain('AO 03/2027');
    sessionEnded('signed-out', 'u1', () => undefined);
    await waitFor(async () => expect(await keptSheet()).toBe(''));

    // Signed in again: kept again, then gone when the account moves to another company.
    reopen('u1');
    await keep('u1', 'contract.facts.00000000-0000-4000-8000-0000000007a7', factsOf(sheet()));
    expect(await keptSheet()).toContain('AO 03/2027');
    sessionSwitched('u1', () => undefined);
    await waitFor(async () => expect(await keptSheet()).toBe(''));
    reopen('u1');
  });

  it('asks nothing without contract:read, and the worksite offers no way in', async () => {
    api.onGet(SHEET_URL).reply(200, sheet());
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, [Permission.WORKSITE_READ]);
    // « Not allowed » once the rights are answered, not merely asked for: they may come late.
    expect(await screen.findByText('Vous ne pouvez pas lire la fiche du marché de ce chantier.')).toBeTruthy();
    expect(sheetGets()).toBe(0);
    await screen.unmount();

    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, [Permission.WORKSITE_READ]);
    await screen.findByText('RN7 nord');
    // Once the rights are read — the Activité tab, under worksite:read, says so — never before: a way in absent only because they are late proves nothing.
    await screen.findByText('Activité');
    expect(screen.queryByLabelText('Fiche du marché')).toBeNull();
    await screen.unmount();

    // contract:read on another worksite only: nothing here.
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, READER, null, ['villa']);
    // « Not allowed » once the rights are answered, not merely asked for: they may come late.
    expect(await screen.findByText('Vous ne pouvez pas lire la fiche du marché de ce chantier.')).toBeTruthy();
    expect(sheetGets()).toBe(0);
  });

  it('says it is loading, never « not allowed », while the account’s rights are being read', async () => {
    api.onGet(SHEET_URL).reply(200, sheet());
    let answer: (value: [number, unknown]) => void = () => undefined;
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, READER, null, ['00000000-0000-4000-8000-0000000007a7'], () => new Promise((resolve) => (answer = resolve)));
    expect(await screen.findByText('Lecture de la fiche du marché…')).toBeTruthy();
    expect(screen.queryByText('Vous ne pouvez pas lire la fiche du marché de ce chantier.')).toBeNull();
    await act(async () => answer([200, grantOf(READER, ['00000000-0000-4000-8000-0000000007a7'])]));
    expect(await screen.findByText('Marché RN7')).toBeTruthy();
    expect(screen.queryByText('Vous ne pouvez pas lire la fiche du marché de ce chantier.')).toBeNull();
  });

  it('says the sheet could not be read, never « not allowed », when the rights could not be — and reads them again on Réessayer', async () => {
    api.onGet(SHEET_URL).reply(200, sheet());
    let fails = true;
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, READER, null, ['00000000-0000-4000-8000-0000000007a7'], async () => (fails ? [500, {}] : [200, grantOf(READER, ['00000000-0000-4000-8000-0000000007a7'])]));
    expect(await screen.findByText('La fiche du marché n’a pas pu être lue.')).toBeTruthy();
    expect(screen.queryByText('Vous ne pouvez pas lire la fiche du marché de ce chantier.')).toBeNull();
    fails = false;
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText('Marché RN7')).toBeTruthy();
  });

  it('is opened from the worksite with contract:read', async () => {
    api.onGet(SHEET_URL).reply(200, sheet());
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />);
    await fireEvent.press(await screen.findByLabelText('Fiche du marché'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/contract', params: { worksite: '00000000-0000-4000-8000-0000000007a7' } });
  });

  it('speaks tounsi, the time in its six forms', async () => {
    api.onGet(SHEET_URL).reply(200, sheet({ durationDays: 2 }));
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, READER, 'ar');
    expect(await screen.findByText('بطاقة الصفقة')).toBeTruthy();
    fact('مدّة الإنجاز', 'يومين');
    fact('الأداء على القيمة المضافة', '19٪');
    fact('مراجعة الأسوام', 'أسوام ثابتة');
    // Thousands spaced in Arabic too, never `Intl`’s « 2.000 » (shared’s formatQuantity, #714).
    fact('خطيّة التأخير', '1/2\u202f000 من المبلغ في النهار');
  });

  it('reads back only what this app writes', () => {
    const kept = factsOf(sheet())!;
    expect(isKeptFacts(kept)).toBe(true);
    expect(isKeptFacts(null)).toBe(true);
    expect(isKeptFacts({ ...kept, amountExclTax: 1 })).toBe(false);
    expect(isKeptFacts({ ...kept, sources: {} })).toBe(false);
    expect(isKeptFacts({ ...kept, orderToStartDate: '01/01/2027' })).toBe(false);
    expect(isKeptFacts({ ...kept, vatPermille: 1001 })).toBe(false);
    expect(isKeptFacts({ ...kept, penaltyPerDayDivisor: 0 })).toBe(false);
    expect(isKeptFacts({ ...kept, label: '' })).toBe(false);
    expect(isKeptFacts([])).toBe(false);
  });
});

describe('the market’s amounts (docs/28)', () => {
  const AMOUNTS_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/contract/amounts`;
  const AMOUNTS: IWorksiteContractAmounts = {
    amountExclTax: 1_234_567_500,
    vat: 234_567_825,
    amountInclTax: 1_469_135_325,
    performanceBond: 30_864_188,
    retention: 123_456_750,
    penaltyPerDay: 617_284,
    penaltyCap: null,
    source: { fileId: 'dao-file-1', page: 12, unit: 'page' },
    updatedAt: '2026-12-01T10:00:00.000Z',
  };
  const MANAGER = [...READER, Permission.BUDGET_READ];
  const amountGets = () => api.history.get.filter((call) => `${BASE}${call.url}` === AMOUNTS_URL || call.url === AMOUNTS_URL).length;

  it('says them online with budget:read on the worksite, to the millime — and never keeps them', async () => {
    api.onGet(SHEET_URL).reply(200, sheet());
    api.onGet(AMOUNTS_URL).reply(200, AMOUNTS);
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, MANAGER);
    expect(await screen.findByText('Montants du marché')).toBeTruthy();
    expect(await screen.findByText(dt('1 234 567,500 DT'))).toBeTruthy();
    expect(screen.getByText(dt('1 234 567,500 DT'))).toBeTruthy();
    expect(screen.getByText(dt('1 469 135,325 DT'))).toBeTruthy();
    // Not worked out: said in a word, never 0.
    expect(screen.getByText('Non calculé')).toBeTruthy();
    expect(await keptText()).not.toMatch(/(?<!\d)(?:1234567500|1469135325|617284)(?!\d)|amountExclTax|amounts/);
  });

  it('budget:read taken away while open: the amounts leave the memory at once, the sheet stays; contract:read too: all of it', async () => {
    const WS7 = '00000000-0000-4000-8000-0000000007a7';
    api.onGet(SHEET_URL).reply(200, sheet());
    api.onGet(AMOUNTS_URL).reply(200, AMOUNTS);
    await open(<ContractScreen worksiteId={WS7} />, MANAGER);
    expect(await screen.findByText(dt('1 469 135,325 DT'))).toBeTruthy();
    api.onGet(`${BASE}/me/access`).reply(200, grantOf(READER, [WS7]));
    await act(() => queries.invalidateQueries({ queryKey: MY_ACCESS_KEY }));
    await waitFor(() => expect(screen.queryByText('Montants du marché')).toBeNull());
    expect(queries.getQueryData(contractKeys.amounts('u1', WS7))).toBeUndefined();
    expect(queries.getQueryData(contractKeys.facts('u1', WS7))).toBeDefined();
    api.onGet(`${BASE}/me/access`).reply(200, grantOf([], [WS7]));
    await act(() => queries.invalidateQueries({ queryKey: MY_ACCESS_KEY }));
    await waitFor(() => expect(queries.getQueriesData({ queryKey: contractKeys.all }).filter(([, data]) => data !== undefined)).toEqual([]));
  });

  describe('back in the app (focus)', () => {
    const WS7 = '00000000-0000-4000-8000-0000000007a7';
    const sent: string[] = [];
    /** From now on: the order the requests leave in — the rights, slowly; the amounts. */
    const track = (permissions: Permission[]) => {
      sent.length = 0;
      api.onGet(`${BASE}/me/access`).reply(async () => {
        sent.push('access');
        await new Promise((done) => setTimeout(done, 100));
        return [200, grantOf(permissions, [WS7])];
      });
      api.onGet(AMOUNTS_URL).reply(() => {
        sent.push('amounts');
        return [200, AMOUNTS];
      });
    };
    const backInTheApp = async () =>
      act(async () => {
        // The rights stale (a minute gone), then the app back in the foreground.
        await queries.invalidateQueries({ queryKey: MY_ACCESS_KEY, refetchType: 'none' });
        // The amounts stale too: without the fix, the focus would read them alongside the rights.
        await queries.invalidateQueries({ queryKey: contractKeys.amounts('u1', WS7), refetchType: 'none' });
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
    afterEach(() => focusManager.setFocused(undefined));

    it('budget:read taken away meanwhile: the rights read, the amounts never asked — no 403', async () => {
      api.onGet(SHEET_URL).reply(200, sheet());
      api.onGet(AMOUNTS_URL).reply(200, AMOUNTS);
      await open(<ContractScreen worksiteId={WS7} />, MANAGER);
      expect(await screen.findByText(dt('1 469 135,325 DT'))).toBeTruthy();
      track(READER);
      await backInTheApp();
      await waitFor(() => expect(screen.queryByText('Montants du marché')).toBeNull());
      expect(sent).toEqual(['access']);
    });

    it('budget:read still held: the amounts read again after the rights answered — never alongside', async () => {
      api.onGet(SHEET_URL).reply(200, sheet());
      api.onGet(AMOUNTS_URL).reply(200, AMOUNTS);
      await open(<ContractScreen worksiteId={WS7} />, MANAGER);
      expect(await screen.findByText(dt('1 469 135,325 DT'))).toBeTruthy();
      track(MANAGER);
      await backInTheApp();
      await waitFor(() => expect(sent).toEqual(['access']));
      await waitFor(() => expect(sent).toEqual(['access', 'amounts']));
      expect(screen.getByText(dt('1 469 135,325 DT'))).toBeTruthy();
    });
  });

  it('is not there at all without budget:read on the worksite — on another one only, or none', async () => {
    api.onGet(SHEET_URL).reply(200, sheet());
    api.onGet(AMOUNTS_URL).reply(200, AMOUNTS);
    const elsewhere = async (): Promise<[number, unknown]> => [
      200,
      { accesses: [...grantOf(READER, ['00000000-0000-4000-8000-0000000007a7']).accesses, { profileId: 'p2', profileName: 'Budget', permissions: [Permission.BUDGET_READ], allWorksites: false, worksiteIds: ['villa'] }] },
    ];
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, READER, null, ['00000000-0000-4000-8000-0000000007a7'], elsewhere);
    await screen.findByText('Marché RN7');
    await act(async () => new Promise((done) => setTimeout(done, 50)));
    expect(screen.queryByText('Montants du marché')).toBeNull();
    expect(amountGets()).toBe(0);
    await screen.unmount();

    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    await screen.findByText('Marché RN7');
    await act(async () => new Promise((done) => setTimeout(done, 50)));
    expect(screen.queryByText('Montants du marché')).toBeNull();
    expect(amountGets()).toBe(0);
  });

  it('says offline that they are read online, and asks nothing', async () => {
    await keep('u1', 'contract.facts.00000000-0000-4000-8000-0000000007a7', factsOf(sheet()));
    // The rights read before, kept for offline.
    await keep('u1', 'access', { accesses: grantOf(MANAGER, ['00000000-0000-4000-8000-0000000007a7']).accesses.map(({ permissions, allWorksites, worksiteIds }) => ({ permissions, allWorksites, worksiteIds })) });
    goOffline();
    api.onGet(SHEET_URL).networkError();
    api.onGet(AMOUNTS_URL).reply(200, AMOUNTS);
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, MANAGER);
    await screen.findByText('Marché RN7');
    expect(await screen.findByText('Les montants se lisent en ligne : ils ne sont jamais gardés sur le téléphone.')).toBeTruthy();
    expect(amountGets()).toBe(0);
  });

  it('says they could not be read, and reads them again on Réessayer', async () => {
    api.onGet(SHEET_URL).reply(200, sheet());
    api.onGet(AMOUNTS_URL).replyOnce(500, {}).onGet(AMOUNTS_URL).reply(200, AMOUNTS);
    // The road read, so that one Réessayer only is said.
    api.onGet(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/linear-view`).reply(200, { worksiteId: '00000000-0000-4000-8000-0000000007a7', extent: null, layers: [], total: 0, page: 1, limit: 50 });
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, MANAGER);
    expect(await screen.findByText('Les montants du marché n’ont pas pu être lus.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText(dt('1 234 567,500 DT'))).toBeTruthy();
  });

  it('says nothing of them when there is no sheet', async () => {
    api.onGet(SHEET_URL).reply(200, null);
    api.onGet(AMOUNTS_URL).reply(200, null);
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, MANAGER);
    await screen.findByText('Pas encore de fiche du marché pour ce chantier.');
    expect(screen.queryByText('Montants du marché')).toBeNull();
    expect(amountGets()).toBe(0);
  });

  it('speaks tounsi', async () => {
    api.onGet(SHEET_URL).reply(200, sheet());
    api.onGet(AMOUNTS_URL).reply(200, AMOUNTS);
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, MANAGER, 'ar');
    expect(await screen.findByText('مبالغ الصفقة')).toBeTruthy();
    expect(await screen.findByText(dt('1 234 567,500 د.ت'))).toBeTruthy();
    expect(screen.getByText('موش محسوب')).toBeTruthy();
  });
});

describe('the road, layer by layer (linear view)', () => {
  const LINEAR_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/linear-view`;
  const layer = (over: Partial<ILinearLayer> = {}): ILinearLayer => ({
    taskContractItemId: 'tci-1',
    taskId: 't1',
    taskLabel: 'Couche de base, tranche 1',
    contractItemId: 'ci-1',
    number: '3.2',
    label: 'Grave bitume',
    unit: 'm²',
    planned: { startM: 1000, endM: 2000 },
    done: [{ startM: 1000, endM: 1250 }],
    doneMetres: 250,
    doneWithinPlannedMetres: 250,
    entriesWithoutPk: 0,
    ...over,
  });
  const VIEW: ILinearView = { worksiteId: '00000000-0000-4000-8000-0000000007a7', extent: { startM: 0, endM: 4000 }, layers: [layer()], total: 1, page: 1, limit: 50 };
  const slowly = (body: unknown) => async (): Promise<[number, unknown]> => { await new Promise((done) => setTimeout(done, 300)); return [200, body]; };
  const linearGets = () => api.history.get.filter((call) => `${BASE}${call.url}` === LINEAR_URL || call.url === LINEAR_URL);

  it('draws the planned stretch and what is done along the whole worksite, says them in words, and never keeps them', async () => {
    api.onGet(SHEET_URL).reply(200, sheet());
    api.onGet(LINEAR_URL).reply(slowly({ ...VIEW, layers: [layer(), layer({ taskContractItemId: 'tci-2', planned: null, done: [], doneMetres: 40, doneWithinPlannedMetres: null, entriesWithoutPk: 2 })] }));
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    // The title is there at once, the road later (slowly): wait for the road itself, never for the title.
    expect(await screen.findByText('Prévu \u2066PK 1+000 → 2+000\u2069 · \u2066250\u2069 m faits sur \u20661000\u2069 m prévus')).toBeTruthy();
    expect(screen.getByText('Sur la route')).toBeTruthy();
    expect(screen.getByLabelText('3.2 Grave bitume, Couche de base, tranche 1, Prévu PK 1+000 → 2+000 · 250 m faits sur 1000 m prévus')).toBeTruthy();
    // On the line from PK 0+000 to 4+000: planned from a quarter to half, done its first sixteenth.
    const line = screen.getByTestId('line-tci-1');
    expect(StyleSheet.flatten(within(line).getByTestId('planned').props.style)).toMatchObject({ start: '25%', width: '25%' });
    expect(StyleSheet.flatten(within(line).getByTestId('done').props.style)).toMatchObject({ start: '25%', width: '6.25%' });
    // No planned stretch: what is done, and the entries placed nowhere.
    expect(screen.getByText('Aucun tronçon prévu · \u206640\u2069 m faits · 2 saisies sans PK')).toBeTruthy();
    expect(within(screen.getByTestId('line-tci-2')).queryByTestId('planned')).toBeNull();
    // The ends drawn, not read: the words say the stretches.
    expect(screen.getByText('PK 0+000', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText('PK 4+000', { includeHiddenElements: true })).toBeTruthy();
    expect(linearGets()[0]?.params).toEqual({ page: 1, limit: 50 });
    expect(await keptText()).not.toMatch(/Grave bitume|linear|doneMetres/);
  });

  it('turns the pages, the extent the whole worksite’s', async () => {
    api.onGet(SHEET_URL).reply(200, sheet());
    api.onGet(LINEAR_URL).reply((config) => [200, { ...VIEW, total: 120, page: config.params.page, layers: [layer({ label: `Couche page ${config.params.page}` })] }]);
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText('Page 1 sur 3')).toBeTruthy();
    await fireEvent.press(screen.getByText('Suivant'));
    expect(await screen.findByText('3.2 · \u2068Couche page 2\u2069')).toBeTruthy();
    expect(screen.getByText('Page 2 sur 3')).toBeTruthy();
    expect(linearGets().map((call) => call.params.page)).toEqual([1, 2]);
  });

  it('says there is nothing on the road yet — with or without a sheet', async () => {
    api.onGet(SHEET_URL).reply(200, null);
    api.onGet(LINEAR_URL).reply(200, { ...VIEW, extent: null, layers: [], total: 0 });
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText(/^Rien à placer sur la route pour l’instant/)).toBeTruthy();
  });

  it('says offline that the road is read online, and asks nothing', async () => {
    await keep('u1', 'contract.facts.00000000-0000-4000-8000-0000000007a7', factsOf(sheet()));
    await keep('u1', 'access', { accesses: grantOf(READER, ['00000000-0000-4000-8000-0000000007a7']).accesses.map(({ permissions, allWorksites, worksiteIds }) => ({ permissions, allWorksites, worksiteIds })) });
    goOffline();
    api.onGet(SHEET_URL).networkError();
    api.onGet(LINEAR_URL).reply(200, VIEW);
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    await screen.findByText('Marché RN7');
    expect(await screen.findByText('La route se lit en ligne : elle change à chaque saisie.')).toBeTruthy();
    expect(linearGets()).toHaveLength(0);
  });

  it('says the road could not be read, and reads it again on Réessayer', async () => {
    api.onGet(SHEET_URL).reply(200, sheet());
    api.onGet(LINEAR_URL).replyOnce(500, {}).onGet(LINEAR_URL).reply(200, VIEW);
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText('La route n’a pas pu être lue.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText('3.2 · \u2068Grave bitume\u2069')).toBeTruthy();
  });

  it('asks nothing without worksite:read, the route’s other right', async () => {
    api.onGet(SHEET_URL).reply(200, sheet());
    api.onGet(LINEAR_URL).reply(200, VIEW);
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, [Permission.CONTRACT_READ]);
    await screen.findByText('Marché RN7');
    await act(async () => new Promise((done) => setTimeout(done, 50)));
    expect(screen.queryByText('Sur la route')).toBeNull();
    expect(linearGets()).toHaveLength(0);
  });

  it('speaks tounsi, the count said from three on, the figures left to right', async () => {
    api.onGet(SHEET_URL).reply(200, sheet());
    api.onGet(LINEAR_URL).reply(slowly({ ...VIEW, layers: [layer({ entriesWithoutPk: 3 })] }));
    await open(<ContractScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, READER, 'ar');
    expect(await screen.findByText('مبرمج \u2066PK 1+000 → 2+000\u2069 · \u2066250\u2069 م مكمولين من \u20661000\u2069 م مبرمجين · 3 تسجيلات بلا PK')).toBeTruthy();
    expect(screen.getByText('على الطريق')).toBeTruthy();
  });

  it('places a stretch on the line: clipped to the worksite, never thinner than a hair', () => {
    const extent = { startM: 1000, endM: 2000 };
    expect(stretchOnLine({ startM: 500, endM: 1500 }, extent)).toEqual({ start: 0, width: 50 });
    expect(stretchOnLine({ startM: 1900, endM: 2500 }, extent)).toEqual({ start: 90, width: 10 });
    expect(stretchOnLine({ startM: 1500, endM: 1500 }, extent)).toEqual({ start: 50, width: 0.5 });
    // A worksite of one point: no division by zero.
    expect(stretchOnLine({ startM: 0, endM: 0 }, { startM: 0, endM: 0 })).toEqual({ start: 0, width: 0.5 });
  });
});
