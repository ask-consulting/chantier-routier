import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { EQUIPMENT_LOG_ERRORS, Permission, type IEquipmentDay, type IMyWorksite } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { siteDay } from '@/features/attendance/model/attendance';
import { dayBefore } from '@/features/quantities/model/quantity';
import { formatDay } from '@/features/journal/model/day';
import { sessionEnded } from '@/features/session/session-ends';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { reopen } from '@/shared/offline/device-store';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { pressTwice } from '@/test/press-twice';
import type { QueuedLog } from './offline/queue';
import { EquipmentDayQueueProvider } from './offline/queue-provider';
import { isKeptMachine, keepQueue, readDay, readQueue } from './offline/storage';
import { EquipmentDayScreen } from './ui/equipment-day-screen';
import { WorksiteScreen } from '@/features/worksites/ui/worksite-screen';

let mockKeys = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-${String((mockKeys += 1)).padStart(12, '0')}` }));
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const DAY_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/equipment-day`;
const LOG_URL = `${BASE}/equipment-logs`;
const FOREMAN = [Permission.WORKSITE_READ, Permission.EQUIPMENT_LOG];
const today = siteDay();
const yesterday = dayBefore(today);

// What the API answers — a price slipped in, and who logged: neither goes further.
const DAY = {
  date: today,
  machines: [
    {
      equipmentId: 'niv-1',
      designation: 'Niveleuse',
      fleetNumber: 'N12',
      previousMeter: { reading: 4505.5, on: yesterday },
      nextMeter: null,
      log: null,
      dailyRate: 120_000,
    },
    {
      equipmentId: 'cyl-1',
      designation: 'Compacteur',
      fleetNumber: null,
      previousMeter: null,
      nextMeter: null,
      log: { id: 'l1', worksiteId: '00000000-0000-4000-8000-0000000007a7', equipmentId: 'cyl-1', date: today, meterReading: null, runningHours: 6, breakdownHours: 0, tankLiters: null, stationLiters: null, note: null, byLabel: 'Amel B.', clockAdjusted: false, updatedAt: '2026-12-10T17:00:00.000Z' },
    },
  ],
} as unknown as IEquipmentDay;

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
  api.onGet(DAY_URL).reply(200, DAY);
});
afterEach(() => {
  api.restore();
  renewals.restore();
  jest.restoreAllMocks();
});

async function open(permissions: string[] = FOREMAN, locale: string | null = null) {
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] }] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          <EquipmentDayQueueProvider>
            <EquipmentDayScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />
          </EquipmentDayQueueProvider>
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const posts = () => api.history.post.filter((call) => call.url?.endsWith('/equipment-logs')).map((call) => JSON.parse(call.data as string) as Record<string, unknown>);

async function enter(values: { meter?: string; running?: string; breakdown?: string; tank?: string; station?: string }) {
  await fireEvent.press(await screen.findByLabelText('Relever : Niveleuse N12'));
  const name = 'Niveleuse N12';
  if (values.meter !== undefined) await fireEvent.changeText(screen.getByLabelText(`Horomètre du soir (h), ${name}`), values.meter);
  if (values.running !== undefined) await fireEvent.changeText(screen.getByLabelText(`Heures de marche, ${name}`), values.running);
  if (values.breakdown !== undefined) await fireEvent.changeText(screen.getByLabelText(`Heures de panne, ${name}`), values.breakdown);
  if (values.tank !== undefined) await fireEvent.changeText(screen.getByLabelText(`Gasoil pris à la cuve (L), ${name}`), values.tank);
  if (values.station !== undefined) await fireEvent.changeText(screen.getByLabelText(`Gasoil pris à la station (L), ${name}`), values.station);
  await fireEvent.press(screen.getByText('Enregistrer'));
}

describe('the machines of the day (docs/30 §6)', () => {
  it('lists those assigned that day, each with its state — and keeps neither price nor author on the phone', async () => {
    await open();
    expect(await screen.findByText('À relever')).toBeTruthy();
    expect(screen.getByText('Relevé : 6 heures de marche')).toBeTruthy();
    await waitFor(async () => expect((await readDay('u1', '00000000-0000-4000-8000-0000000007a7', today))?.value).toHaveLength(2));
    expect(JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()))).not.toMatch(/(?<!\d)(?:120000)(?!\d)|dailyRate|byLabel|Amel B/);
    await screen.unmount();
  });

  it('asks nothing without equipment:log on the worksite', async () => {
    await open([Permission.WORKSITE_READ, Permission.EQUIPMENT_READ]);
    expect(await screen.findByText('Vous ne pouvez pas relever les engins de ce chantier.')).toBeTruthy();
    expect(api.history.get.some((call) => call.url?.startsWith(DAY_URL))).toBe(false);
    await screen.unmount();
  });

  it('reads another day when one is chosen', async () => {
    await open();
    await screen.findByText('À relever');
    await fireEvent.press(screen.getByText('Hier'));
    await waitFor(() => expect(api.history.get.some((call) => call.url?.endsWith('/worksites/00000000-0000-4000-8000-0000000007a7/equipment-day') && call.params?.date === yesterday)).toBe(true));
    await screen.unmount();
  });
});

describe('the bounds, checked before sending', () => {
  it('a meter going back is said with its last reading, and nothing is sent', async () => {
    await open();
    await enter({ meter: '4500', running: '7' });
    expect(screen.getByText(`L’horomètre ne recule pas : il disait 4505,5 h le ${formatDay(yesterday, 'fr')}.`)).toBeTruthy();
    expect(posts()).toHaveLength(0);
    expect((await readQueue('u1')).queue).toHaveLength(0);
    await screen.unmount();
  });

  it('a jump past 24 h a day, and running plus broken past 24 h: both said', async () => {
    await open();
    await enter({ meter: '45120', running: '20', breakdown: '5' });
    expect(screen.getByText(/Plus de 24 heures par jour depuis 4505,5 h/)).toBeTruthy();
    expect(screen.getByText('Marche et panne ensemble dépassent 24 heures.')).toBeTruthy();
    expect(posts()).toHaveLength(0);
    await screen.unmount();
  });

  it('the tank and the station together past the day’s bound: said, nothing kept', async () => {
    await open();
    await enter({ running: '7', tank: '1 900', station: '100,1' });
    expect(screen.getByText('Cuve et station ensemble dépassent 2000 litres.')).toBeTruthy();
    expect(posts()).toHaveLength(0);
    expect((await readQueue('u1')).queue).toHaveLength(0);
    await screen.unmount();
  });
});

describe('sending', () => {
  it('logs under a key of its own: the contract’s body', async () => {
    api.onPost(LOG_URL).reply(201, {});
    await open();
    await enter({ meter: '4 512', running: '7', breakdown: '1', tank: '100', station: '20,5' });
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual({
      clientId: expect.stringMatching(/^00000000-0000-4000-8000-\d{12}$/),
      worksiteId: '00000000-0000-4000-8000-0000000007a7',
      equipmentId: 'niv-1',
      date: today,
      meterReading: 4512,
      runningHours: 7,
      breakdownHours: 1,
      tankLiters: 100,
      stationLiters: 20.5,
      note: null,
    });
    await screen.unmount();
  });

  it('offline: kept and said, then sent once back online under the same key', async () => {
    await open();
    await screen.findByText('À relever');
    goOffline();
    api.onPost(LOG_URL).reply(201, {});
    await enter({ meter: '4512', running: '7', breakdown: '1', station: '120' });
    expect(await screen.findByText('Pas encore envoyé : horomètre 4512, 7 heures de marche, 1 heure de panne, 120 litres à la station')).toBeTruthy();
    expect(posts()).toHaveLength(0);
    await act(async () => goOnline());
    await waitFor(() => expect(posts()).toHaveLength(1));
    await screen.unmount();
  });

  it('pressed twice in the same instant: one log, under its first key', async () => {
    await open();
    await fireEvent.press(await screen.findByLabelText('Relever : Niveleuse N12'));
    await fireEvent.changeText(screen.getByLabelText('Heures de marche, Niveleuse N12'), '7');
    goOffline();
    const drawn = mockKeys;
    await pressTwice(screen.getByText('Enregistrer'));
    await screen.findByText(/Pas encore envoyé : 7 heures/);
    expect((await readQueue('u1')).queue.map((entry) => entry.key)).toEqual([`00000000-0000-4000-8000-${String(drawn + 1).padStart(12, '0')}`]);
    expect((await readQueue('u1')).queue[0]).toMatchObject({ designation: 'Niveleuse', fleetNumber: 'N12' });
    goOnline();
    await screen.unmount();
  });

  it('a second log of the same machine and day, the first still waiting: it takes its place, under a new key', async () => {
    await open();
    await screen.findByText('À relever');
    goOffline();
    await enter({ running: '7' });
    await screen.findByText(/Pas encore envoyé : 7 heures/);
    const first = (await readQueue('u1')).queue[0]!.key;
    await fireEvent.press(screen.getByLabelText('Relever : Niveleuse N12'));
    await fireEvent.changeText(screen.getByLabelText('Heures de marche, Niveleuse N12'), '8');
    await fireEvent.press(screen.getByText('Enregistrer'));
    await waitFor(async () => expect((await readQueue('u1')).queue.map((entry) => entry.runningHours)).toEqual([8]));
    expect((await readQueue('u1')).queue[0]!.key).not.toBe(first);
    goOnline();
    await screen.unmount();
  });

  it('a refusal is said on the machine, and the entry taken off the phone', async () => {
    api.onPost(LOG_URL).reply(409, { statusCode: 409, message: 'x', errors: [{ field: 'equipmentId', code: EQUIPMENT_LOG_ERRORS.alreadyLogged, message: 'x' }] });
    await open();
    await enter({ running: '7' });
    expect(await screen.findByText('Refusé : cet engin a déjà son relevé ce jour-là.')).toBeTruthy();
    expect(posts()).toHaveLength(1);
    await fireEvent.press(screen.getByText('Retirer du téléphone'));
    expect(await screen.findByText('À relever')).toBeTruthy();
    await screen.unmount();
  });
});

describe('what the phone keeps', () => {
  const machine = { equipmentId: 'niv-1', designation: 'Niveleuse', fleetNumber: null, previousMeter: null, nextMeter: null, log: null };

  it('a machine as written, and nothing more: a price slipped in rejects it', () => {
    expect(isKeptMachine(machine)).toBe(true);
    expect(isKeptMachine({ ...machine, dailyRate: 120_000 })).toBe(false);
    const log = { id: 'l1', meterReading: null, runningHours: 6, breakdownHours: 0, tankLiters: 100, stationLiters: 20, note: null, updatedAt: 'x' };
    expect(isKeptMachine({ ...machine, log })).toBe(true);
    expect(isKeptMachine({ ...machine, log: { ...log, stationLiters: '20' } })).toBe(false);
    expect(isKeptMachine({ ...machine, log: { ...log, tankLiters: '100' } })).toBe(false);
    expect(isKeptMachine({ ...machine, log: { id: 'l1', meterReading: null, runningHours: 6, breakdownHours: 0, tankLiters: null, stationLiters: null, note: null, updatedAt: 'x', byLabel: 'Amel B.' } })).toBe(false);
  });

  it('a queued entry with a field more is never sent', async () => {
    const entry: QueuedLog = { key: 'k1', worksiteId: '00000000-0000-4000-8000-0000000007a7', equipmentId: 'niv-1', designation: 'Niveleuse', date: today, meterReading: null, runningHours: 7, breakdownHours: 0, tankLiters: null, stationLiters: null, note: null, queuedAt: Date.now(), attempts: 0, nextTryAt: Date.now() };
    await keepQueue('u1', [entry, { ...entry, key: 'k2', cost: 5 } as QueuedLog]);
    expect((await readQueue('u1')).queue.map((one) => one.key)).toEqual(['k1']);
  });

  it('is gone when the account signs out', async () => {
    await open();
    await screen.findByText('À relever');
    await waitFor(async () => expect(await readDay('u1', '00000000-0000-4000-8000-0000000007a7', today)).not.toBeNull());
    await screen.unmount();
    sessionEnded('signed-out', 'u1', () => undefined);
    await waitFor(async () => expect(await readDay('u1', '00000000-0000-4000-8000-0000000007a7', today)).toBeNull());
    reopen('u1');
  });
});

describe('in Arabic', () => {
  it('speaks tounsi, the hours in their forms', async () => {
    await open(FOREMAN, 'ar');
    expect(await screen.findByText('تسجّلت: 6 سوايع خدمة')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('سجّل: Niveleuse N12'));
    await fireEvent.changeText(screen.getByLabelText('سوايع الخدمة، Niveleuse N12'), '20');
    await fireEvent.changeText(screen.getByLabelText('سوايع الطيحة، Niveleuse N12'), '5');
    await fireEvent.press(screen.getAllByText('سجّل').at(-1)!);
    expect(screen.getByText('الخدمة والطيحة مع بعضهم يفوتو 24 ساعة.')).toBeTruthy();
    await screen.unmount();
  });
});

describe('logs entered day after day without network', () => {
  it('bound one another: today’s meter is checked against yesterday’s, still in the queue', async () => {
    // Each day as the API tells it: the meter's previous reading, the day before the one asked.
    api.onGet(DAY_URL).reply((config) => {
      const date = String(config.params?.date);
      const [niv, cyl] = DAY.machines;
      return [200, { date, machines: [{ ...niv, previousMeter: { reading: 4505.5, on: dayBefore(date) } }, cyl] }];
    });
    await open();
    await screen.findByText('À relever');
    goOffline();
    // Yesterday first, read on the machine at 4 520.
    await fireEvent.press(screen.getByText('Hier'));
    await waitFor(() => expect(api.history.get.some((call) => call.params?.date === yesterday)).toBe(true));
    await enter({ meter: '4520', running: '8' });
    await screen.findByText(/Pas encore envoyé : horomètre 4520/);
    // Then today: 4 512 would pass the API's previous reading (4 505,5), not yesterday's still queued.
    await fireEvent.press(screen.getByText('Aujourd’hui'));
    await enter({ meter: '4512', running: '7' });
    expect(await screen.findByText(`L’horomètre ne recule pas : il disait 4520 h le ${formatDay(yesterday, 'fr')}.`)).toBeTruthy();
    expect((await readQueue('u1')).queue.map((entry) => entry.date)).toEqual([yesterday]);
    goOnline();
    await screen.unmount();
  });
});

describe('the switch', () => {
  it('stays closed until the API serves the routes: the worksite offers no way in, even with equipment:log', async () => {
    expect(jest.requireActual<typeof import('./ready')>('./ready').EQUIPMENT_DAY_READY).toBe(false);
    const RN7: IMyWorksite = { id: '00000000-0000-4000-8000-0000000007a7', code: 'RN7', name: 'RN7 nord', client: null, plannedStartDate: null, plannedEndDate: null, health: 'ok', progress: 40, plannedProgress: 45, delayDays: 0, phases: [], nextSteps: [], memberCount: 6 };
    api.onGet(`${BASE}/my-worksites/00000000-0000-4000-8000-0000000007a7`).reply(200, RN7);
    api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions: FOREMAN, allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] }] });
    await render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SessionProvider>
          <I18nProvider accountLocale={null} known>
            <WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />
          </I18nProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    // The rights read, the worksite shown: still no way in.
    await screen.findByText('Voir le planning');
    await act(async () => new Promise((done) => setTimeout(done, 50)));
    expect(screen.queryByText('Engins du jour')).toBeNull();
  });
});
