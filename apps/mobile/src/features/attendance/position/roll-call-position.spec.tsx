import { I18nProvider } from '@/shared/i18n/i18n-provider';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { Permission, type IAttendanceDay } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { SessionProvider } from '@/features/session/session-provider';
import { resetMocks } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { siteDay } from '../model/attendance';
import { AttendanceQueueProvider } from '../offline/queue-provider';
import { RollCallScreen } from '../ui/roll-call-screen';

jest.mock('./ready', () => ({ ROLL_CALL_POSITION_READY: true }));
const mockLocation = {
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
};
jest.mock('expo-location', () => mockLocation);
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const WS = { id: '00000000-0000-4000-8000-0000000007a1', code: 'RN7', name: 'RN7 nord' };
const TODAY = siteDay();
const DAY_URL = `${BASE}/worksites/${WS.id}/attendance/${TODAY}`;
const day = (validatedAt: string | null): IAttendanceDay => ({
  worksiteId: WS.id,
  date: TODAY,
  validatedAt,
  validatedBy: validatedAt ? 'u1' : null,
  entries: [{ workerId: 'w1', workerName: 'Hedi Jaziri', qualification: 'Manœuvre', present: true, hours: 8, taskId: null, tasks: [], corrections: [] }],
});
/** Read just now: a position older than 2 min is never sent. */
let READ_AT: string;

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  jest.clearAllMocks();
  await AsyncStorage.clear();
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn' });
  api.onGet(`${BASE}/my-worksites`).reply(200, [WS]);
  api.onGet(DAY_URL).reply(200, day(null));
  api.onPost(`${DAY_URL}/validate`).reply(200, day('2026-12-10T09:00:05.000Z'));
  READ_AT = new Date().toISOString();
  mockLocation.getCurrentPositionAsync.mockResolvedValue({ coords: { latitude: 36.80004, longitude: 10.18006, accuracy: 15 }, timestamp: Date.parse(READ_AT) });
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

async function open(permissions: Permission[]) {
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: [WS.id] }] });
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <AttendanceQueueProvider>
          <I18nProvider accountLocale="fr" known>
            <RollCallScreen />
          </I18nProvider>
        </AttendanceQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

const sent = () => api.history.post.filter((call) => call.url?.endsWith('/validate')).map((call) => (call.data === undefined ? undefined : JSON.parse(call.data)));

describe('the position at roll call, switched on', () => {
  it('asks at « Valider » the first time, and sends what was read with the validation', async () => {
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
    mockLocation.requestForegroundPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    const view = await open([Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD, Permission.TIMESHEET_MANAGE]);

    await fireEvent.press(await screen.findByText('Valider le pointage'));
    await waitFor(() => expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(1));
    expect(mockLocation.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText('Confirmer'));

    expect(await screen.findByText(/Pointage validé\./)).toBeTruthy();
    expect(sent()).toEqual([{ position: { lat: 36.8, lng: 10.1801, accuracyM: 15, at: READ_AT } }]);
    await view.unmount();
  });

  it('refused, the validation still goes — with no position', async () => {
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
    mockLocation.requestForegroundPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });
    const view = await open([Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD, Permission.TIMESHEET_MANAGE]);

    await fireEvent.press(await screen.findByText('Valider le pointage'));
    await waitFor(() => expect(mockLocation.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1));
    await fireEvent.press(screen.getByText('Confirmer'));

    expect(await screen.findByText(/Pointage validé\./)).toBeTruthy();
    expect(sent()).toEqual([{ position: null }]);
    expect(mockLocation.getCurrentPositionAsync).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('never sends a position read more than 2 min before the confirmation', async () => {
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    mockLocation.getCurrentPositionAsync.mockResolvedValue({
      coords: { latitude: 36.80004, longitude: 10.18006, accuracy: 15 },
      timestamp: Date.now() - 120_001,
    });
    const view = await open([Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD, Permission.TIMESHEET_MANAGE]);

    await fireEvent.press(await screen.findByText('Valider le pointage'));
    await waitFor(() => expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalled());
    await fireEvent.press(screen.getByText('Confirmer'));

    expect(await screen.findByText(/Pointage validé\./)).toBeTruthy();
    expect(sent()).toEqual([{ position: null }]);
    await view.unmount();
  });

  it('reads nothing for whoever only taps', async () => {
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    const view = await open([Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD]);

    expect(await screen.findByText('Hedi Jaziri')).toBeTruthy();
    expect(screen.queryByText('Valider le pointage')).toBeNull();
    expect(mockLocation.getForegroundPermissionsAsync).not.toHaveBeenCalled();
    await view.unmount();
  });
});
