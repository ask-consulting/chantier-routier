import AsyncStorage from '@react-native-async-storage/async-storage';
import { ControlResult, PlanNodeLevel, siteToday, type IMyWorksite, type IWorksiteTask } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { keep, read } from '@/shared/offline/device-store';
import { resetMocks } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { readPlan } from './storage';
import { PlanningScreen } from './ui/planning-screen';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const PLAN = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/plan`;
const DAY_MS = 86_400_000;
const TODAY = siteToday(new Date());
const day = (offset: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);

const task = (label: string, more: Partial<IWorksiteTask> = {}): IWorksiteTask => ({
  id: label,
  level: PlanNodeLevel.SUBTASK,
  label,
  isControl: false,
  plannedStart: null,
  plannedEnd: null,
  progress: 0,
  children: [],
  ...more,
});
const TREE: IWorksiteTask[] = [
  task('Terrassement', {
    level: PlanNodeLevel.PHASE,
    progress: 40,
    children: [
      task('Déblai', { plannedStart: day(-20), plannedEnd: day(-5), progress: 30 }),
      task('Remblai', { plannedStart: day(2), plannedEnd: day(12) }),
      task('Essai de plaque', {
        isControl: true,
        plannedStart: day(-10),
        plannedEnd: day(3),
        progress: 0,
        lastCheck: { result: ControlResult.ACCEPTED, checkedAt: `${day(-1)}T09:00:00.000Z`, checkedByLabel: 'Sami T.', comment: 'Plaque conforme, voir photo', photoCount: 1, clockAdjusted: false },
      }),
    ],
  }),
  task('Réception', { level: PlanNodeLevel.PHASE }),
];
const WORKSITE: IMyWorksite = {
  id: '00000000-0000-4000-8000-0000000007a7',
  code: 'RN7',
  name: 'RN7 nord',
  client: null,
  plannedStartDate: null,
  plannedEndDate: null,
  health: 'late',
  progress: 42,
  plannedProgress: 50,
  delayDays: 5,
  phases: [],
  nextSteps: [],
  memberCount: 3,
};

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
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions: ['worksite:read'], allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] }] });
  api.onGet(`${BASE}/my-worksites/00000000-0000-4000-8000-0000000007a7`).reply(200, WORKSITE);
});
afterEach(() => {
  // A spy left behind (Intl, above) never reaches the next test, even when this one fails.
  jest.restoreAllMocks();
  api.restore();
  renewals.restore();
});

async function open(locale: string | null = null) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          <PlanningScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

describe('the planning, read (docs/24)', () => {
  it('says what is late, what comes in the next seven days, and every phase — who checked, online', async () => {
    api.onGet(PLAN).reply(200, { tasks: TREE });
    await open();

    expect(await screen.findByText('En retard')).toBeTruthy();
    expect(screen.getByText('Avancement 42 % — prévu 50 % aujourd’hui')).toBeTruthy();
    expect(screen.getByLabelText(/^Déblai, dans Terrassement, 5 jours de retard, avancement 30 %$/)).toBeTruthy();
    expect(screen.getByText('Les 7 prochains jours')).toBeTruthy();
    // Ends within the seven days with no progress at all: shown.
    expect(screen.getByLabelText(/^Essai de plaque, dans Terrassement, finit le .+, Contrôle : Acceptée?, .+, par Sami T\., avancement 0 %$/)).toBeTruthy();
    expect(screen.getByLabelText(/^Remblai, dans Terrassement, commence le /)).toBeTruthy();
    // Every phase, folded; a tap opens it.
    expect(screen.getByText('Tout le planning')).toBeTruthy();
    expect(screen.getByLabelText(/^Réception, sans dates, avancement 0 %$/)).toBeTruthy();
    const phase = screen.getByRole('button', { name: /^Terrassement, du / });
    expect(phase.props.accessibilityState).toMatchObject({ expanded: false });
    expect(screen.getAllByText('Remblai')).toHaveLength(1);
    await fireEvent.press(phase);
    expect(screen.getAllByText('Remblai')).toHaveLength(2);
  });

  it('with its links closed (docs/33), neither keeps nor shows the links nor the actual dates the API may send', async () => {
    const withLinks = TREE.map((one) => ({ ...one, children: one.children.map((child) => ({ ...child, actualStart: day(-6), actualEnd: null })) }));
    api.onGet(PLAN).reply(200, { tasks: withLinks, links: [{ id: 'l1', predecessorId: 'Déblai', successorId: 'Remblai', kind: 'finish_start', lagDays: 0 }] });
    await open();
    await screen.findByText('En retard');
    await waitFor(async () => expect(await readPlan('u1', '00000000-0000-4000-8000-0000000007a7')).not.toBeNull());
    const kept = (await readPlan('u1', '00000000-0000-4000-8000-0000000007a7'))!.value;
    expect(kept.links).toEqual([]);
    expect(JSON.stringify(kept.lines)).not.toMatch(/actualStart|actualEnd/);
    expect(screen.queryByText(/après|décide de la date de fin/)).toBeNull();
    // Links kept by a version with them open: not read back while closed.
    await keep('u1', 'planning.00000000-0000-4000-8000-0000000007a7', { lines: kept.lines, links: [{ predecessorId: 'deblai', successorId: 'remblai', lagDays: 0 }] });
    expect((await readPlan('u1', '00000000-0000-4000-8000-0000000007a7'))!.value.links).toEqual([]);
  });

  it('keeps only the listed fields — no comment, nobody named — and reads them back without network', async () => {
    api.onGet(PLAN).reply(200, { tasks: TREE });
    await open();
    await screen.findByText('En retard');
    await waitFor(async () => expect(await readPlan('u1', '00000000-0000-4000-8000-0000000007a7')).not.toBeNull());
    const kept = JSON.stringify((await read<unknown>('u1', 'planning.00000000-0000-4000-8000-0000000007a7'))!.value);
    expect(kept).not.toContain('Sami');
    expect(kept).not.toContain('Plaque conforme');
    expect(kept).not.toContain('photoCount');
    expect(kept).toContain('"result":"accepted"');

    await screen.unmount();
    api.onGet(PLAN).networkError();
    api.onGet(`${BASE}/my-worksites/00000000-0000-4000-8000-0000000007a7`).networkError();
    await open();
    expect(await screen.findByText(/^Hors réseau : planning lu le /)).toBeTruthy();
    expect(screen.getByLabelText(/^Essai de plaque, .*Contrôle : Acceptée?, [^,]+, avancement 0 %$/)).toBeTruthy();
    expect(screen.queryByText(/Sami/)).toBeNull();
  });

  it('erases the kept planning once the worksite is out of reach (404, 403) — never shown as « hors réseau »', async () => {
    api.onGet(PLAN).reply(200, { tasks: TREE });
    await open();
    await screen.findByText('En retard');
    await waitFor(async () => expect(await readPlan('u1', '00000000-0000-4000-8000-0000000007a7')).not.toBeNull());
    await screen.unmount();

    api.onGet(PLAN).reply(404, { message: 'Not found' });
    await open();
    expect(await screen.findByText('Le planning n’a pas pu être lu.')).toBeTruthy();
    await waitFor(async () => expect(await readPlan('u1', '00000000-0000-4000-8000-0000000007a7')).toBeNull());
  });

  it('refuses a kept planning with a field more: an amount added one day is never shown', async () => {
    api.onGet(PLAN).networkError();
    const { keep } = jest.requireActual<typeof import('@/shared/offline/device-store')>('@/shared/offline/device-store');
    await keep('u1', 'planning.00000000-0000-4000-8000-0000000007a7', [{ id: 'a', level: 'phase', label: 'A', isControl: false, plannedStart: null, plannedEnd: null, progress: 0, children: [], amount: 12_500 }]);
    expect(await readPlan('u1', '00000000-0000-4000-8000-0000000007a7')).toBeNull();
  });

  it('says the day of a check on the site’s clock: 00:30 in Tunis is that day, not the day before', async () => {
    // 2026-12-08 at 00:30 in Tunis (UTC+1) is 2026-12-07 at 23:30 UTC.
    const control = task('Essai de plaque', {
      isControl: true,
      plannedStart: day(-10),
      plannedEnd: day(3),
      lastCheck: { result: ControlResult.ACCEPTED, checkedAt: '2026-12-07T23:30:00.000Z', checkedByLabel: 'Sami T.', comment: null, photoCount: 1, clockAdjusted: false },
    });
    api.onGet(PLAN).reply(200, { tasks: [control] });
    await open();
    // In the coming days, and in the tree that says each lowest line's state.
    expect((await screen.findAllByLabelText(/Contrôle : Accepté, mar\. 8, par Sami T\./)).length).toBeGreaterThan(0);
    expect(screen.queryAllByLabelText(/lun\. 7/)).toEqual([]);
  });

  it('says the full day where Intl cannot say it short (Hermes)', async () => {
    const Real = Intl.DateTimeFormat;
    jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(((locale: string, options?: Intl.DateTimeFormatOptions) => {
      if (options?.weekday === 'short') {
        throw new RangeError('weekday: short');
      }
      return new Real(locale, options);
    }) as unknown as typeof Intl.DateTimeFormat);
    api.onGet(PLAN).reply(200, { tasks: [task('Remblai', { plannedStart: day(2), plannedEnd: day(12) })] });
    await open();
    const full = new Real('fr-TN', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${day(2)}T00:00:00Z`));
    expect(await screen.findByText(`commence le ${full}`)).toBeTruthy();
  });

  it('speaks Arabic, the path separator kept as it is (U+203A)', async () => {
    api.onGet(PLAN).reply(200, { tasks: TREE });
    await open('ar');
    expect(await screen.findByText('متأخّر')).toBeTruthy();
    // The worksite's delay in its head, and the line's.
    expect(screen.getAllByText('متأخّر 5 أيام')).toHaveLength(2);
    const path = screen.getAllByText(/Terrassement/).find((node) => typeof node.props.children === 'string' && node.props.children.startsWith('\u2068'))!;
    expect(path.props.children).toBe('\u2068Terrassement\u2069');
    expect(screen.getAllByText('السبعة أيام الجايين')).toHaveLength(1);
  });
});
