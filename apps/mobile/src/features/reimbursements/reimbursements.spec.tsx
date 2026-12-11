import AsyncStorage from '@react-native-async-storage/async-storage';
import { dt } from '@/test/money';
import type { IMyReimbursements } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider } from '@/features/session/session-provider';
import { SettingsScreen } from '@/features/settings/ui/settings-screen';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks, router } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { myReimbursementsKey } from './api';
import { MY_REIMBURSEMENTS_READY } from './ready';
import { MyReimbursementsScreen } from './ui/my-reimbursements-screen';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const isolated = (text: string) => `${String.fromCharCode(0x2068)}${text}${String.fromCharCode(0x2069)}`;
const MINE: IMyReimbursements = {
  ownPocketTotal: 85_500,
  reimbursedTotal: 50_000,
  owed: 35_500,
  since: '2026-11-20',
  expenses: [
    { id: 'e1', spentOn: '2026-11-20', label: 'Gasoil', amount: 20_500, worksiteName: 'RN7 nord' },
    { id: 'e2', spentOn: '2026-11-02', label: null, amount: 65_000, worksiteName: 'RR117 Sousse' },
  ],
  expensesTruncated: false,
  reimbursements: [
    { id: 'r1', amount: 50_000, paidOn: '2026-11-30', via: 'payroll', cancelled: false },
    { id: 'r2', amount: 10_000, paidOn: '2026-11-25', via: 'hand', cancelled: true },
  ],
  advances: [{ date: '2026-12-03', amount: 100_000, worksiteName: 'RN7 nord' }],
};

let api: MockAdapter;
let renewals: MockAdapter;
let client: QueryClient;
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, { id: 'u1', firstName: 'Sami', lastName: 'T.', email: 'sami@b.tn', locale: null });
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

async function open(ui: React.ReactElement = <MyReimbursementsScreen />, locale: 'fr' | 'ar' = 'fr') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          {ui}
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

describe('my reimbursements', () => {
  it('says what is owed, since when, and what makes it', async () => {
    api.onGet(`${BASE}/me/reimbursements`).reply(200, MINE);
    const view = await open();

    expect(await screen.findByText(dt('35,500 DT'))).toBeTruthy();
    expect(screen.getByText(/^Depuis le /)).toBeTruthy();
    expect(screen.getByText(`Payé de votre poche : ${dt('85,500 DT')} · remboursé : ${dt('50,000 DT')}`)).toBeTruthy();
    expect(screen.getByText(isolated('Gasoil'))).toBeTruthy();
    expect(screen.getByText('Dépense sans libellé')).toBeTruthy();
    expect(screen.getByText(new RegExp(isolated('RR117 Sousse')))).toBeTruthy();
    expect(screen.getByText('Sur la paie')).toBeTruthy();
    expect(screen.getByText('En main propre')).toBeTruthy();
    expect(screen.getAllByText('Annulé')).toHaveLength(1);
    expect(screen.getByText('Avances sur la paie du mois')).toBeTruthy();
    expect(screen.getByText(dt('100,000 DT'))).toBeTruthy();
    expect(screen.queryByText(/Seules les dépenses/)).toBeNull();
    await view.unmount();
  });

  it('says when the list of expenses was cut', async () => {
    api.onGet(`${BASE}/me/reimbursements`).reply(200, { ...MINE, expensesTruncated: true });
    const view = await open();
    expect(await screen.findByText('La liste est coupée : d’abord les dépenses pas encore remboursées, puis les dernières remboursées. Le bureau a la liste entière.')).toBeTruthy();
    await view.unmount();
  });

  it('shows no advances for an account linked to no worker, and says when nothing was ever paid', async () => {
    api.onGet(`${BASE}/me/reimbursements`).reply(200, {
      ...MINE,
      ownPocketTotal: 0,
      reimbursedTotal: 0,
      owed: 0,
      since: null,
      expenses: [],
      reimbursements: [],
      advances: null,
    });
    const view = await open();
    expect(await screen.findByText('Aucune dépense de votre poche, aucun remboursement ni aucune avance pour l’instant.')).toBeTruthy();
    expect(screen.queryByText('Avances sur la paie du mois')).toBeNull();
    expect(screen.queryByText(/^Depuis le /)).toBeNull();
    // Nothing owed is not « too much paid back ».
    expect(screen.queryByText(/On vous a remboursé plus/)).toBeNull();
    await view.unmount();
  });

  it('shows no advances when the month has none', async () => {
    api.onGet(`${BASE}/me/reimbursements`).reply(200, { ...MINE, advances: [] });
    const view = await open();
    await screen.findByText(dt('35,500 DT'));
    expect(screen.queryByText('Avances sur la paie du mois')).toBeNull();
    await view.unmount();
  });

  it('says it when more was paid back than spent', async () => {
    api.onGet(`${BASE}/me/reimbursements`).reply(200, { ...MINE, owed: -10_000, since: null });
    const view = await open();
    expect(await screen.findByText(dt('-10,000 DT'))).toBeTruthy();
    expect(screen.getByText(/On vous a remboursé plus que vos dépenses/)).toBeTruthy();
    await view.unmount();
  });

  it('reads online only: offline, nothing asked, and said why', async () => {
    goOffline();
    api.onGet(`${BASE}/me/reimbursements`).reply(200, MINE);
    const view = await open();
    expect(await screen.findByText('Vos remboursements se lisent en ligne : aucun montant n’est gardé sur le téléphone.')).toBeTruthy();
    expect(api.history.get.filter((call) => call.url?.endsWith('/me/reimbursements'))).toHaveLength(0);
    await view.unmount();
  });

  it('forgets the amounts a minute after the screen is left, and never pauses them for later', async () => {
    api.onGet(`${BASE}/me/reimbursements`).reply(200, MINE);
    const view = await open();
    await screen.findByText(dt('35,500 DT'));
    const query = client.getQueryCache().find({ queryKey: myReimbursementsKey('u1') })!;
    expect(query.options.gcTime).toBe(60_000);
    expect(query.options.networkMode).toBe('online');
    await view.unmount();
  });

  it('a failed reading is said, and tried again on demand', async () => {
    api.onGet(`${BASE}/me/reimbursements`).replyOnce(500, {}).onGet(`${BASE}/me/reimbursements`).reply(200, MINE);
    const view = await open();
    expect(await screen.findByText('Vos remboursements n’ont pas pu être lus.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText(dt('35,500 DT'))).toBeTruthy();
    await view.unmount();
  });

  it('says it in tounsi', async () => {
    api.onGet(`${BASE}/me/reimbursements`).reply(200, MINE);
    const view = await open(<MyReimbursementsScreen />, 'ar');
    expect(await screen.findByText('الشركة مدينتلك')).toBeTruthy();
    expect(screen.getByText(dt('35,500 د.ت'))).toBeTruthy();
    expect(screen.getByText('مع الشهرية')).toBeTruthy();
    await view.unmount();
  });

  it('open: « Ce qu’on me doit » in « Mon compte » leads to the screen — never a title that reads as one’s pay', async () => {
    expect(MY_REIMBURSEMENTS_READY).toBe(true);
    const view = await open(<SettingsScreen />);
    await fireEvent.press(await screen.findByText('Ce qu’on me doit'));
    expect(router.push).toHaveBeenCalledWith('/my-reimbursements');
    expect(screen.queryByText('Mes remboursements')).toBeNull();
    await view.unmount();
  });

  it('in tounsi, the entry says what the company gives back — not « my pay »', async () => {
    const view = await open(<SettingsScreen />, 'ar');
    expect(await screen.findByText('المصاريف اللي ترجعلي')).toBeTruthy();
    expect(screen.queryByText('الخلاص متاعي')).toBeNull();
    await view.unmount();
  });
});
