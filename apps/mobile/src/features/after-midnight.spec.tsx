import AsyncStorage from '@react-native-async-storage/async-storage';
import { Permission, type IMyWorksite } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import type { ReactNode } from 'react';
import { AttendanceQueueProvider } from '@/features/attendance/offline/queue-provider';
import { RollCallScreen } from '@/features/attendance/ui/roll-call-screen';
import { EquipmentDayQueueProvider } from '@/features/equipment-day/offline/queue-provider';
import { EquipmentDayScreen } from '@/features/equipment-day/ui/equipment-day-screen';
import { ExpenseQueueProvider } from '@/features/expenses/offline/queue-provider';
import { ExpenseScreen } from '@/features/expenses/ui/expense-screen';
import { HseQueueProvider } from '@/features/hse/offline/queue-provider';
import { ReportScreen } from '@/features/hse/ui/report-screen';
import { TalkScreen } from '@/features/hse/ui/talk-screen';
import { JournalQueueProvider } from '@/features/journal/offline/queue-provider';
import { JournalScreen } from '@/features/journal/ui/journal-screen';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { holdClock } from '@/test/clock';
import { resetMocks } from '@/test/mocks';
import { goOnline } from '@/test/network';

/**
 * Half past midnight in Tunis, where the UTC day is still the day before: what
 * a foreman enters is of the new day. Every other test starts at noon
 * (`jest.setup.js`), where the two are the same day and a mix-up would not show.
 */
const NOW = '2026-12-08T23:30:00.000Z';
const TODAY = '2026-12-09';
const UTC_DAY = '2026-12-08';

jest.mock('@/features/hse/hse-ready', () => ({ HSE_READY: true }));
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
const WS = '00000000-0000-4000-8000-00000000a001';
const W1 = '00000000-0000-4000-8000-000000007731';
const SITE = `${BASE}/worksites/${WS}`;
const worksite: IMyWorksite = { id: WS, code: 'RN7', name: 'RN7 nord', client: null, plannedStartDate: null, plannedEndDate: null, health: 'ok', progress: 0, plannedProgress: 0, delayDays: 0, phases: [], nextSteps: [], memberCount: 1 };
const rollCall = (date: string) => ({ worksiteId: WS, date, validatedAt: null, validatedBy: null, entries: [{ workerId: W1, workerName: 'Hedi Jaziri', qualification: 'Manœuvre', present: null, hours: null, taskId: null, tasks: [], corrections: [] }] });

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  mockKeys = 0;
  await AsyncStorage.clear();
  goOnline();
  holdClock(new Date(NOW));
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null });
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions: Object.values(Permission), allWorksites: false, worksiteIds: [WS] }] });
  api.onGet(`${BASE}/my-worksites`).reply(200, [worksite]);
  // Whatever day is asked for is answered: the test looks at which one was.
  api.onGet(/\/attendance\/\d{4}-\d{2}-\d{2}$/).reply((config) => [200, rollCall(config.url!.slice(-10))]);
  api.onPut(/\/attendance\/\d{4}-\d{2}-\d{2}\/workers\//).reply((config) => [200, rollCall(/\d{4}-\d{2}-\d{2}/.exec(config.url!)![0])]);
  api.onGet(`${SITE}/equipment-day`).reply((config) => [
    200,
    { date: (config.params as { date: string }).date, machines: [{ equipmentId: 'niv-1', designation: 'Niveleuse', fleetNumber: null, previousMeter: null, nextMeter: null, log: null }] },
  ]);
  api.onGet(`${SITE}/hse-events/team`).reply(200, [{ workerId: W1, name: 'Hedi Jaziri' }]);
  api.onPost().reply(201, { id: 'x1', late: false, clockAdjusted: false, taskDropped: false });
});
afterEach(() => {
  api.restore();
  renewals.restore();
  jest.useRealTimers();
});

const open = (of: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <I18nProvider accountLocale="fr" known>
          <AttendanceQueueProvider>
            <ExpenseQueueProvider>
              <JournalQueueProvider>
                <EquipmentDayQueueProvider>
                  <HseQueueProvider>{of}</HseQueueProvider>
                </EquipmentDayQueueProvider>
              </JournalQueueProvider>
            </ExpenseQueueProvider>
          </AttendanceQueueProvider>
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
const sent = async (method: 'post' | 'put', path: RegExp) => {
  const calls = () => api.history[method].filter((call) => path.test(call.url ?? ''));
  await waitFor(() => expect(calls()).toHaveLength(1));
  return { url: calls()[0]!.url!, body: JSON.parse(calls()[0]!.data as string) as Record<string, unknown> };
};
/** No read of the day before, by its UTC name. */
const neverAsked = () => expect(api.history.get.filter((call) => `${call.url} ${JSON.stringify(call.params ?? {})}`.includes(UTC_DAY))).toEqual([]);

describe('at 00:30 in Tunis, still the day before in UTC', () => {
  it('the clock held is that one', () => {
    expect(new Date().toISOString()).toBe(NOW);
    expect(new Date().toISOString().slice(0, 10)).toBe(UTC_DAY);
  });

  it('the roll call: the new day is read, and the tap is its own', async () => {
    const view = await open(<RollCallScreen />);
    await fireEvent.press(await screen.findByLabelText('Hedi Jaziri, pas encore pointé'));
    expect((await sent('put', /\/workers\//)).url).toContain(`/attendance/${TODAY}/workers/`);
    // The day before is read too, for « comme hier » — after the day itself, never instead.
    expect(api.history.get.flatMap((call) => /\/attendance\/(.*)$/.exec(call.url ?? '')?.[1] ?? [])[0]).toBe(TODAY);
    await view.unmount();
  });

  it('the machines of the day: read and logged on the new day', async () => {
    const view = await open(<EquipmentDayScreen worksiteId={WS} />);
    await fireEvent.press(await screen.findByLabelText('Relever : Niveleuse'));
    await fireEvent.changeText(screen.getByLabelText('Heures de marche, Niveleuse'), '7');
    await fireEvent.press(screen.getByText('Enregistrer'));
    expect((await sent('post', /\/equipment-logs$/)).body).toMatchObject({ date: TODAY });
    neverAsked();
    await view.unmount();
  });

  it('a safety report: this very instant, the team of the new day', async () => {
    const view = await open(<ReportScreen />);
    await fireEvent.press(await screen.findByText('Accident'));
    await fireEvent.press(await screen.findByText('\u2068Hedi Jaziri\u2069'));
    await fireEvent.press(screen.getByText('Soins sur place'));
    await fireEvent.changeText(screen.getByLabelText('Ce qui s’est passé'), 'Doigt coincé.');
    await fireEvent.press(screen.getByText('Envoyer la déclaration'));
    expect(Date.parse((await sent('post', /\/hse-events$/)).body.occurredAt as string)).toBe(Date.parse(NOW));
    expect(api.history.get.filter((call) => call.url?.endsWith('/hse-events/team')).map((call) => call.params as unknown)).toEqual([{ date: TODAY }]);
    neverAsked();
    await view.unmount();
  });

  it('a safety talk: of the new day', async () => {
    const view = await open(<TalkScreen worksiteId={WS} />);
    await fireEvent.press(await screen.findByText('Chaleur'));
    await fireEvent.press(await screen.findByText('Hedi Jaziri'));
    await fireEvent.press(screen.getByText('Enregistrer'));
    expect((await sent('post', /\/safety-talks$/)).body).toMatchObject({ date: TODAY });
    neverAsked();
    await view.unmount();
  });

  it('a journal note: on the new day’s page, noted at this instant', async () => {
    const view = await open(<JournalScreen />);
    await fireEvent.press(await screen.findByText('Incident'));
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), 'Canalisation touchée.');
    await fireEvent.press(screen.getByText('Garder la note'));
    const { url, body } = await sent('post', /\/entries$/);
    expect(url).toContain(`/journal/${TODAY}/entries`);
    expect(body).toMatchObject({ notedAt: NOW });
    await view.unmount();
  });

  it('an expense: paid the new day — « Hier » is the day that has just ended', async () => {
    const pay = async () => {
      await fireEvent.changeText(await screen.findByLabelText('Montant'), '12,5');
      await fireEvent.press(screen.getByText('Carburant'));
      await fireEvent.press(screen.getByText('De ma poche'));
    };
    const view = await open(<ExpenseScreen />);
    await pay();
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    expect((await sent('post', /\/expenses$/)).body).toMatchObject({ spentOn: TODAY });
    await view.unmount();

    api.resetHistory();
    const again = await open(<ExpenseScreen />);
    await pay();
    await fireEvent.press(screen.getByText('Hier'));
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    expect((await sent('post', /\/expenses$/)).body).toMatchObject({ spentOn: UTC_DAY });
    await again.unmount();
  });
});
