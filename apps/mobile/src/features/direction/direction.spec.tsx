import AsyncStorage from '@react-native-async-storage/async-storage';
import { dt } from '@/test/money';
import { FinanceAlertKind, FigureAlertKind, Permission, type IWorksiteFinanceSummary } from '@chantia/shared';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { useState, type ReactElement } from 'react';
import { AppState, StyleSheet, Text, type AppStateStatus } from 'react-native';
import MenuScreen from '@/app/(tabs)/menu';
import DirectionRoute from '@/app/direction';
import { SessionProvider, useSession } from '@/features/session/session-provider';
import { MY_ACCESS_KEY } from '@/features/session/use-permission';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { reopen } from '@/shared/offline/device-store';
import { resetMocks, router } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { directionKey } from './queries';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const URL = `${BASE}/finances/worksites`;
const id = (n: number) => `00000000-0000-4000-8000-00000000d00${n}`;
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };
const row = (n: number, name: string, more: Partial<IWorksiteFinanceSummary> = {}): IWorksiteFinanceSummary => ({
  worksiteId: id(n),
  code: `CODE-${n}`,
  name,
  budget: 4_000_000,
  costToDate: 1_000_000,
  progress: 40,
  expectedMargin: 500_000,
  plannedEnd: '2027-03-31',
  forecastEnd: null,
  alertCount: 0,
  risk: null,
  ...more,
});
/** As the API may send them: in no order of risk. */
const ROWS = [
  row(1, 'Villa'),
  row(2, 'Pont', { risk: FigureAlertKind.LATE, alertCount: 1, forecastEnd: '2027-05-15' }),
  row(3, 'RN7', { risk: FinanceAlertKind.OVERRUN, alertCount: 3, budget: 2_000_000, costToDate: 2_123_456 }),
  row(4, 'Réseau', { risk: FinanceAlertKind.DRIFT, alertCount: 1, budget: null, expectedMargin: null }),
];
const grant = (budgetOn: number[], readOn = [1, 2, 3, 4]) => ({
  accesses: [
    { profileId: 'p1', profileName: 'Chef', permissions: [Permission.WORKSITE_READ, Permission.MATERIAL_READ], allWorksites: false, worksiteIds: readOn.map(id) },
    { profileId: 'p2', profileName: 'Direction', permissions: budgetOn.length ? [Permission.BUDGET_READ] : [], allWorksites: false, worksiteIds: budgetOn.map(id) },
  ],
});

let api: MockAdapter;
let renewals: MockAdapter;
let queries: QueryClient;
const listeners = new Set<(state: AppStateStatus) => void>();
let appState: jest.SpyInstance;
/** As the phone tells the app. */
const appIs = (state: AppStateStatus) => act(async () => [...listeners].forEach((listener) => listener(state)));
let view: Awaited<ReturnType<typeof render>> | undefined;
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  reopen(ME.id);
  goOnline();
  listeners.clear();
  appState = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.add(listener as (state: AppStateStatus) => void);
    return { remove: () => listeners.delete(listener as (state: AppStateStatus) => void) } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/me/access`).reply(200, grant([1, 2, 3, 4]));
  api.onGet(URL).reply(200, ROWS);
});
afterEach(async () => {
  appState.mockRestore();
  focusManager.setFocused(undefined);
  await view?.unmount();
  view = undefined;
  queries.clear();
  api.restore();
  renewals.restore();
});

async function open(node: ReactElement = <DirectionRoute />, locale = 'fr') {
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  view = await render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          {node}
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
/** The screen, closed and opened again. */
function Closable() {
  const [there, setThere] = useState(true);
  return (
    <>
      <Text onPress={() => setThere(!there)}>toggle</Text>
      {there && <DirectionRoute />}
    </>
  );
}
function Switching() {
  const { user, switchAccount } = useSession();
  return (
    <>
      <Text>{user?.firstName ?? ''}</Text>
      <Text onPress={() => void switchAccount('u2')}>switch</Text>
      <DirectionRoute />
    </>
  );
}
const iso = (text: string) => `\u2068${text}\u2069`;
const asked = () => api.history.get.filter((call) => call.url === '/finances/worksites').length;
const opened = () => screen.queryAllByLabelText(/^Ouvrir le chantier/).map((button) => (button.props.accessibilityLabel as string).slice(-30).replace(/.*\u2068|\u2069/g, ''));

describe('the direction’s view (docs/20 §4)', () => {
  it('the most at risk first: an overrun, a drift, a delay, then the rest', async () => {
    await open();
    await screen.findByText(iso('RN7'));
    expect(opened()).toEqual(['RN7', 'Réseau', 'Pont', 'Villa']);
    expect(screen.getByText('Dépassement')).toBeTruthy();
    expect(screen.getByText('106 % du budget')).toBeTruthy();
    expect(screen.getByText('3 alertes')).toBeTruthy();
    expect(screen.getByText('Pas de budget')).toBeTruthy();
    expect(screen.getByText(/au rythme actuel : 15 mai 2027/)).toBeTruthy();
  });

  it('an end past the one planned stands out, one before it does not', async () => {
    api.onGet(URL).reply(200, [ROWS[1], row(1, 'Villa', { forecastEnd: '2027-03-01' })]);
    await open();
    await screen.findByText(iso('Pont'));
    const weight = (date: RegExp) => StyleSheet.flatten(screen.getByText(date).props.style).fontWeight;
    expect(weight(/rythme actuel : 15 mai 2027/)).toBe('600');
    expect(weight(/rythme actuel : 1(er)? mars 2027/)).not.toBe('600');
  });

  it('totals what is known only, and says on how many — never a missing budget as 0', async () => {
    await open();
    // 4 000 + 4 000 + 2 000, the fourth has none.
    expect(await screen.findByText(dt('10 000,000 DT'))).toBeTruthy();
    expect(screen.getByText(dt('5 123,456 DT'))).toBeTruthy();
    expect(screen.getAllByText('sur 3 chantiers sur 4')).toHaveLength(2);
    expect(screen.getByText(/4 chantiers en cours dont vous voyez le budget/)).toBeTruthy();
  });

  it('a total none holds is a dash', async () => {
    api.onGet(URL).reply(200, [ROWS[3]]);
    await open();
    await screen.findByText(iso('Réseau'));
    // The budget and the margin in total, then the worksite's margin.
    expect(screen.getAllByText('—')).toHaveLength(3);
    expect(screen.queryByText(dt('0,000 DT'))).toBeNull();
  });

  it('opens a worksite', async () => {
    api.onGet(URL).reply(200, [ROWS[2]]);
    await open();
    await fireEvent.press(await screen.findByText('Ouvrir le chantier'));
    expect(router.push).toHaveBeenCalledWith(`/worksites/${id(3)}`);
  });

  it('lists, as the API, only where one reads the worksite and its budget — neither right alone, even sent', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, grant([1, 3], [2, 3]));
    await open();
    await screen.findByText(iso('RN7'));
    expect(opened()).toEqual(['RN7']);
    expect(screen.getByText(/1 chantier en cours dont vous voyez le budget/)).toBeTruthy();
  });

  it('keeps no amount on the phone, nor anything the API adds', async () => {
    api.onGet(URL).reply(200, ROWS.map((one) => ({ ...one, payroll: 919_191 })));
    await open();
    await screen.findByText(iso('RN7'));
    expect(JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()))).not.toMatch(/(?<!\d)(?:2123456|4000000|2000000|919191)(?!\d)/);
    expect(JSON.stringify(queries.getQueryData(directionKey(ME.id)))).not.toMatch(/payroll|CODE-/);
  });

  it('one worksite’s budget taken away: its line and its part of the totals go with the rights, before the list is read again', async () => {
    await open();
    await screen.findByText(iso('RN7'));
    let answer: () => void = () => undefined;
    api.onGet(URL).reply(() => new Promise((resolve) => (answer = () => resolve([200, [ROWS[0]]]))));
    api.onGet(`${BASE}/me/access`).reply(200, grant([1]));
    await act(() => queries.invalidateQueries({ queryKey: MY_ACCESS_KEY }));
    await waitFor(() => expect(screen.queryByText(iso('RN7'))).toBeNull());
    expect(opened()).toEqual(['Villa']);
    expect(screen.queryByText(dt('10 000,000 DT'))).toBeNull();
    await act(async () => answer());
  });

  it('held nowhere any more: forgotten at once', async () => {
    await open();
    await screen.findByText(iso('RN7'));
    api.onGet(`${BASE}/me/access`).reply(200, grant([]));
    await act(() => queries.invalidateQueries({ queryKey: MY_ACCESS_KEY }));
    expect(await screen.findByText('Aucun chantier à montrer')).toBeTruthy();
    expect(queries.getQueryData(directionKey(ME.id))).toBeUndefined();
  });

  describe('left and come back to', () => {
    /** What leaves for the API, in order; the rights take their time. */
    const track = (rights: () => [number, unknown]) => {
      const sent: string[] = [];
      api.onGet(`${BASE}/me/access`).reply(async () => {
        sent.push('access');
        await new Promise((done) => setTimeout(done, 60));
        return rights();
      });
      api.onGet(URL).reply(() => {
        sent.push('direction');
        return [200, ROWS.map((one) => ({ ...one, costToDate: 7_000 }))];
      });
      return sent;
    };

    it('behind another app: no amount left, on the screen nor in memory', async () => {
      await open();
      await screen.findByText(iso('RN7'));
      await appIs('background');
      expect(screen.queryByText(iso('RN7'))).toBeNull();
      expect(queries.getQueryData(directionKey(ME.id))).toBeUndefined();
    });

    it('back, even at once: the rights first, the amounts read anew after — never an old one', async () => {
      await open();
      await screen.findByText(iso('RN7'));
      await appIs('background');
      const sent = track(() => [200, grant([1, 2, 3, 4])]);
      await appIs('active');
      await waitFor(() => expect(sent).toEqual(['access']));
      expect(screen.queryByText(iso('RN7'))).toBeNull();
      expect(await screen.findAllByText(dt('7,000 DT'))).toHaveLength(4);
      expect(sent).toEqual(['access', 'direction']);
    });

    it('the right gone meanwhile: the amounts never asked', async () => {
      await open();
      await screen.findByText(iso('RN7'));
      await appIs('background');
      const sent = track(() => [200, grant([])]);
      await appIs('active');
      expect(await screen.findByText('Aucun chantier à montrer')).toBeTruthy();
      expect(sent).toEqual(['access']);
    });

    it('left again before the rights are back: nothing asked behind the other app, nor any amount kept', async () => {
      await open();
      await screen.findByText(iso('RN7'));
      await appIs('background');
      const sent = track(() => [200, grant([1, 2, 3, 4])]);
      await appIs('active');
      await waitFor(() => expect(sent).toEqual(['access']));
      await appIs('background');
      await act(() => new Promise((done) => setTimeout(done, 150)));
      expect(sent).toEqual(['access']);
      expect(queries.getQueryData(directionKey(ME.id))).toBeUndefined();
      await appIs('active');
      expect(await screen.findAllByText(dt('7,000 DT'))).toHaveLength(4);
    });

    it('the cache told the app is in front again: the rights first, the amounts after — never alongside', async () => {
      await open();
      await screen.findByText(iso('RN7'));
      const sent = track(() => [200, grant([1, 2, 3, 4])]);
      await act(async () => {
        await queries.invalidateQueries({ queryKey: MY_ACCESS_KEY, refetchType: 'none' });
        await queries.invalidateQueries({ queryKey: directionKey(ME.id), refetchType: 'none' });
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      await waitFor(() => expect(sent).toEqual(['access']));
      await waitFor(() => expect(sent).toEqual(['access', 'direction']));
    });

    it('the screen closed, the app left, back on it: no amount before they are read anew', async () => {
      await open(<Closable />);
      await screen.findByText(iso('RN7'));
      await fireEvent.press(screen.getByText('toggle'));
      await waitFor(() => expect(queries.getQueryData(directionKey(ME.id))).toBeUndefined());
      await appIs('background');
      await appIs('active');
      let answer: () => void = () => undefined;
      api.onGet(URL).reply(() => new Promise((resolve) => (answer = () => resolve([200, [ROWS[0]]]))));
      const before = asked();
      await fireEvent.press(screen.getByText('toggle'));
      await waitFor(() => expect(asked()).toBe(before + 1));
      expect(screen.queryByText(iso('RN7'))).toBeNull();
      expect(screen.queryByText(/ DT$/)).toBeNull();
      await act(async () => answer());
      expect(await screen.findByText(iso('Villa'))).toBeTruthy();
    });

    it('a glance at the notifications (inactive) is not leaving', async () => {
      await open();
      await screen.findByText(iso('RN7'));
      await appIs('inactive');
      await appIs('active');
      expect(screen.getByText(iso('RN7'))).toBeTruthy();
      expect(asked()).toBe(1);
    });
  });

  it('the former account’s answer, late: nothing of it under the next one, on the screen nor in memory', async () => {
    const NEXT = { ...ME, id: 'u2', firstName: 'Nadia' };
    const answers: ((rows: unknown) => void)[] = [];
    api.onGet(URL).reply(() => new Promise((resolve) => answers.push((rows) => resolve([200, rows]))));
    renewals.onPost('/auth/switch').reply(200, { accessToken: 'access-2', refreshToken: 'refresh-2', expiresIn: 300, user: NEXT });
    await open(<Switching />);
    await waitFor(() => expect(answers).toHaveLength(1));
    await fireEvent.press(screen.getByText('switch'));
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[0]!(ROWS));
    expect(screen.getByText('Nadia')).toBeTruthy();
    expect(screen.queryByText(iso('RN7'))).toBeNull();
    expect(queries.getQueryData(directionKey(NEXT.id))).toBeUndefined();
    expect(queries.getQueryData(directionKey(ME.id))).toBeUndefined();
    await act(async () => answers[1]!([ROWS[0]]));
    expect(await screen.findByText(iso('Villa'))).toBeTruthy();
    expect(opened()).toEqual(['Villa']);
  });

  it('the network lost: no old amount, the screen says it needs it — read anew once it is back', async () => {
    await open();
    await screen.findByText(iso('RN7'));
    await act(async () => goOffline());
    expect(screen.getByText('La vue direction se lit en ligne seulement.')).toBeTruthy();
    expect(screen.queryByText(iso('RN7'))).toBeNull();
    expect(queries.getQueryData(directionKey(ME.id))).toBeUndefined();
    await act(async () => goOnline());
    expect(await screen.findByText(iso('RN7'))).toBeTruthy();
    expect(asked()).toBe(2);
  });

  it('who sees no budget: told so, nothing asked', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, grant([]));
    await open();
    expect(await screen.findByText('Aucun chantier à montrer')).toBeTruthy();
    expect(asked()).toBe(0);
  });

  it.each([
    ['without network', () => api.onGet(URL).networkError(), 'La vue direction se lit en ligne seulement.'],
    ['when the server fails', () => api.onGet(URL).reply(500), 'La vue direction n’a pas pu être lue. Réessayez.'],
  ])('%s: said, and read again', async (_when, fails, said) => {
    fails();
    await open();
    expect(await screen.findByText(said)).toBeTruthy();
    api.onGet(URL).reply(200, ROWS);
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText(iso('RN7'))).toBeTruthy();
  });

  it('speaks Arabic', async () => {
    await open(<DirectionRoute />, 'ar');
    expect(await screen.findByText('تجاوز')).toBeTruthy();
    expect(screen.getByText(/4 حضاير خدّامين تشوف ميزانيتهم/)).toBeTruthy();
  });
});

it.each([
  ['there', [2], true],
  ['not there', [], false],
])('its tile is %s with budget:read held on %j', async (_there, on, shown) => {
  api.onGet(`${BASE}/me/access`).reply(200, grant(on));
  await open(<MenuScreen />);
  await screen.findByLabelText('Matières');
  expect(screen.queryByLabelText('Vue direction') !== null).toBe(shown);
  if (shown) {
    await fireEvent.press(within(screen.getByLabelText('Vue direction')).getByText('Vue direction'));
    expect(router.push).toHaveBeenCalledWith('/direction');
  }
});
