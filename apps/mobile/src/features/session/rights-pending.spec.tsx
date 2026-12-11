import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { Permission, type IMyWorksite } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConsumptionQueueProvider } from '@/features/consumptions/offline/queue-provider';
import { ConsumptionScreen } from '@/features/consumptions/ui/consumption-screen';
import { DeliveryQueueProvider } from '@/features/deliveries/offline/queue-provider';
import { DeliveryScreen } from '@/features/deliveries/ui/delivery-screen';
import { QuantityQueueProvider } from '@/features/quantities/offline/queue-provider';
import { QuantityScreen } from '@/features/quantities/ui/quantity-screen';
import { ControlQueueProvider } from '@/features/worksites/offline/control-queue-provider';
import { DoneQueueProvider } from '@/features/worksites/offline/done-queue-provider';
import { ProgressScreen } from '@/features/worksites/ui/progress-screen';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks, searchParams } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { SessionProvider } from './session-provider';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const RN7: IMyWorksite = {
  id: '00000000-0000-4000-8000-0000000007a7',
  code: 'RN7',
  name: 'RN7 nord',
  client: null,
  plannedStartDate: null,
  plannedEndDate: null,
  health: 'ok',
  progress: 0,
  plannedProgress: 0,
  delayDays: 0,
  phases: [],
  nextSteps: [],
  memberCount: 1,
};

/** Each screen that says « not allowed », with the words it says while the rights are read, and when they cannot be. */
const SCREENS = [
  { name: 'progress', ui: <ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, permissions: [Permission.PROGRESS_RECORD], loading: 'Lecture du planning…', failed: 'Le planning n’a pas pu être lu.', notAllowed: /Vous ne saisissez pas l’avancement/ },
  { name: 'quantities', ui: <QuantityScreen worksiteId="00000000-0000-4000-8000-0000000007a7" taskId="enrobe" taskLabel="Enrobés" />, permissions: [Permission.QUANTITY_RECORD], loading: 'Lecture des articles…', failed: 'Les articles de cette tâche n’ont pas pu être lus.', notAllowed: /Vous ne saisissez pas/ },
  { name: 'consumptions', ui: <ConsumptionScreen worksiteId="00000000-0000-4000-8000-0000000007a7" taskId="enrobe" taskLabel="Enrobés" />, permissions: [Permission.CONSUMPTION_RECORD], loading: 'Lecture des matières…', failed: 'Les matières n’ont pas pu être lues.', notAllowed: /Vous ne pouvez pas saisir/ },
  { name: 'deliveries', ui: <DeliveryScreen />, permissions: [Permission.DELIVERY_RECORD, Permission.PURCHASE_READ], loading: 'Lecture des commandes…', failed: 'Les commandes n’ont pas pu être lues.', notAllowed: /Vous ne pouvez pas lire les commandes/ },
];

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
  api.onGet(`${BASE}/my-worksites`).reply(200, [RN7]);
  // Whatever the screen reads once allowed: never answered, so the screen stays on its own « loading ».
  api.onGet(/\/(worksites|worksite-tasks|purchase-orders|tasks)\//).reply(() => new Promise(() => undefined));
  searchParams.worksite = '00000000-0000-4000-8000-0000000007a7';
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

async function open(ui: React.ReactElement, access: () => Promise<[number, unknown]>) {
  api.onGet(`${BASE}/me/access`).reply(access);
  await render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <I18nProvider accountLocale={null} known>
          <ControlQueueProvider>
            <DoneQueueProvider>
              <QuantityQueueProvider>
                <ConsumptionQueueProvider>
                  <DeliveryQueueProvider>{ui}</DeliveryQueueProvider>
                </ConsumptionQueueProvider>
              </QuantityQueueProvider>
            </DoneQueueProvider>
          </ControlQueueProvider>
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const accessReads = () => api.history.get.filter((call) => call.url?.endsWith('/me/access')).length;
const grant = (permissions: Permission[]) => ({ accesses: [{ profileId: 'p1', profileName: 'Profil', permissions, allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] }] });

describe.each(SCREENS)('the $name screen, before the account’s rights are known', ({ ui, permissions, loading, failed, notAllowed }) => {
  it('says it is loading while they are read — never « not allowed »', async () => {
    let answer: (value: [number, unknown]) => void = () => undefined;
    await open(ui, () => new Promise((resolve) => (answer = resolve)));
    expect(await screen.findByText(loading)).toBeTruthy();
    expect(screen.queryByText(notAllowed)).toBeNull();
    await act(async () => answer([200, grant(permissions)]));
    expect(screen.queryByText(notAllowed)).toBeNull();
  });

  it('says they could not be read, never « not allowed », and reads them again on Réessayer', async () => {
    let fails = true;
    await open(ui, async () => (fails ? [500, {}] : [200, grant(permissions)]));
    expect(await screen.findByText(failed)).toBeTruthy();
    expect(screen.queryByText(notAllowed)).toBeNull();
    fails = false;
    await fireEvent.press(screen.getByText('Réessayer'));
    // The rights are read again, and now allow the screen.
    await waitFor(() => expect(accessReads()).toBe(2));
    await waitFor(() => expect(screen.queryByText(notAllowed)).toBeNull());
  });

  it('says « not allowed » once they are read without the right', async () => {
    await open(ui, async () => [200, grant([Permission.WORKSITE_READ])]);
    expect(await screen.findByText(notAllowed)).toBeTruthy();
  });
});
