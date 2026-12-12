import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { forgetAccount, keep, MAX_AGE_MS, reopen } from '@/shared/offline/device-store';
import { QUEUES } from '@/shared/offline/shelf-names';
import { SessionProvider } from './session-provider';
import { SignInScreen } from './ui/sign-in-screen';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const FR = 'Des saisies pas encore envoyées sont gardées sur ce téléphone, 7 jours au plus. Reconnectez-vous avec le même compte pour les envoyer.';
const AR = 'فما إدخالات مازالو ما تبعثوش، محفوظين في التليفون هذا 7 أيام على الأكثر. ادخل بنفس الحساب باش يتبعثو.';
const ENTRY = [{ key: 'k1', label: 'Gasoil' }];

let renewals: MockAdapter;
let view: Awaited<ReturnType<typeof render>> | undefined;
beforeEach(async () => {
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  await AsyncStorage.clear();
  reopen('u1');
});
afterEach(async () => {
  await view?.unmount();
  view = undefined;
  renewals.restore();
});

/** The app started, nobody signed in — and the sign-in screen settled. */
async function start(locale: 'fr' | 'ar' = 'fr') {
  view = await render(
    <SessionProvider>
      <I18nProvider accountLocale={locale} known>
        <SignInScreen />
      </I18nProvider>
    </SessionProvider>,
  );
  await waitFor(() => expect(AsyncStorage.getAllKeys).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 20));
}

it.each(QUEUES)('%s holds entries, the app started again: said on the sign-in screen', async (queue) => {
  await keep('u1', queue, ENTRY);
  await start();
  expect(await screen.findByText(FR)).toBeTruthy();
  // Nothing of what they say, nor of whose they are.
  expect(screen.queryByText(/Gasoil|u1/)).toBeNull();
});

it('in tounsi', async () => {
  await keep('u1', 'expenses.queue', ENTRY);
  await start('ar');
  expect(await screen.findByText(AR)).toBeTruthy();
});

it('with the session refused at the start: both are said', async () => {
  await keep('u1', 'expenses.queue', ENTRY);
  mockStore.set('chantia.session.refresh', JSON.stringify({ refreshToken: 'refresh-0', accountId: 'u1' }));
  renewals.onPost(/auth\/refresh/).reply(401, {});
  await start();
  expect(await screen.findByText('Votre session a pris fin. Reconnectez-vous.')).toBeTruthy();
  expect(await screen.findByText(FR)).toBeTruthy();
});

it.each([
  ['nothing kept', async () => undefined],
  ['a queue all sent', () => keep('u1', 'expenses.queue', [])],
  ['something read, no entry', () => keep('u1', 'worksites.list', [{ id: 'w1' }])],
  ['entries older than seven days', () => keep('u1', 'expenses.queue', ENTRY, Date.now() - MAX_AGE_MS - 60_000)],
  ['a queue that cannot be read back', () => AsyncStorage.setItem('chantia.device.u1.expenses.queue', '{')],
  ['entries of an account just left, not erased yet', async () => {
    await keep('u1', 'expenses.queue', ENTRY);
    const raw = (await AsyncStorage.getItem('chantia.device.u1.expenses.queue'))!;
    await forgetAccount('u1');
    await AsyncStorage.setItem('chantia.device.u1.expenses.queue', raw);
  }],
])('%s: nothing said', async (_what, prepare) => {
  await prepare();
  await start();
  expect(screen.queryByText(FR)).toBeNull();
});
