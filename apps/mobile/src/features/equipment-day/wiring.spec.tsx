import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { Permission } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { siteDay } from '@/features/attendance/model/attendance';
import { formatDay } from '@/features/journal/model/day';
import { PendingScreen } from '@/features/pending/ui/pending-screen';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resumeWrites } from '@/shared/offline/outbox';
import { TopBanners } from '@/shared/ui/top-banners';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import type { QueuedLog } from './offline/queue';
import { EquipmentDayQueueProvider } from './offline/queue-provider';
import { keepQueue, readQueue } from './offline/storage';
import { DroppedEquipmentLogsBanner } from './ui/dropped-banner';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const DAY = 24 * 60 * 60 * 1000;
const today = siteDay();
const entry = (more: Partial<QueuedLog> = {}): QueuedLog => ({
  key: '00000000-0000-4000-8000-000000000001',
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
  equipmentId: 'niv-1',
  designation: 'Niveleuse',
  date: today,
  meterReading: 4512,
  runningHours: 7.5,
  breakdownHours: 0,
  tankLiters: null,
  stationLiters: null,
  note: null,
  queuedAt: Date.now(),
  attempts: 1,
  nextTryAt: Date.now(),
  ...more,
});

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  resumeWrites();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null });
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] }] });
  api.onGet(`${BASE}/my-worksites`).reply(200, [{ id: '00000000-0000-4000-8000-0000000007a7', code: 'RN7', name: 'RN7 nord', status: 'in_progress' }]);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

async function open(ui: React.ReactElement, locale: string | null = null) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <EquipmentDayQueueProvider>
          <I18nProvider accountLocale={locale} known>
            {ui}
          </I18nProvider>
        </EquipmentDayQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

describe('the day logs, wired to the app (docs/30 §6)', () => {
  it('a log still on the phone is listed in « Envois en attente »: the machine, its hours, its day', async () => {
    goOffline();
    await keepQueue('u1', [entry(), { ...entry(), key: '00000000-0000-4000-8000-0000000000f2', equipmentId: '00000000-0000-4000-8000-0000000000e2', fleetNumber: 'NIV-2' }]);
    await open(<PendingScreen />);
    expect(await screen.findAllByText('Relevé d’engin')).toHaveLength(2);
    expect(screen.getByText(`\u2068Niveleuse NIV-2\u2069 : 7,5 h de marche, ${formatDay(today, 'fr')}`)).toBeTruthy();
    expect(screen.getByText(`\u2068Niveleuse\u2069 : 7,5 h de marche, ${formatDay(today, 'fr')}`)).toBeTruthy();
    goOnline();
    await screen.unmount();
  });

  it('a refused one says why, in the person’s words', async () => {
    goOffline();
    await keepQueue('u1', [entry({ refused: 'alreadyLogged' })]);
    await open(<PendingScreen />);
    expect(await screen.findByText(/cet engin a déjà son relevé ce jour-là/)).toBeTruthy();
    goOnline();
    await screen.unmount();
  });

  it('those given up past seven days are said above every screen, under the status bar, until read', async () => {
    await keepQueue('u1', [entry({ queuedAt: Date.now() - 8 * DAY })]);
    await open(
      <TopBanners>
        <DroppedEquipmentLogsBanner />
      </TopBanners>,
    );
    expect(await screen.findByText('1 relevé d’engin de plus de 7 jours n’a pas pu partir : il est perdu.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Compris'));
    await waitFor(() => expect(screen.queryByText(/relevé d’engin de plus de 7 jours/)).toBeNull());
    expect((await readQueue('u1')).dropped).toBe(0);
    await screen.unmount();
  });

  it('in Arabic, the given-up count in its forms', async () => {
    await keepQueue('u1', [entry({ key: 'k1', queuedAt: Date.now() - 8 * DAY }), entry({ key: 'k2', queuedAt: Date.now() - 8 * DAY })]);
    await open(<DroppedEquipmentLogsBanner />, 'ar');
    expect(await screen.findByText('زوز تسجيلات ماكينات عندهم أكثر من 7 أيام ما تبعثوش: ضاعو.')).toBeTruthy();
    await screen.unmount();
  });
});
