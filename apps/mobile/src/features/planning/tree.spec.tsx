import AsyncStorage from '@react-native-async-storage/async-storage';
import { PlanNodeLevel, type IMyWorksite, type IWorksiteTask } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { doneOverPlanned, parentIds, quantity } from './model/planning';
import { isKeptLine, keptLine } from './storage';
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
const DEEP: IWorksiteTask[] = [
  task('Chaussée', {
    level: PlanNodeLevel.PHASE,
    progress: 50,
    children: [
      task('Couche de base', {
        level: PlanNodeLevel.TASK,
        progress: 50,
        children: [
          task('Enrobés', { progress: 30, progressBy: 'quantities', measure: { planned: 1200, done: 360.456, unit: 't' } }),
          task('Bordures', { progress: 10, progressBy: 'quantities', measure: { planned: 800, done: 80, unit: 'ml' } }),
          task('Installation', { progress: 100, progressBy: 'done', doneAt: '2026-12-07T10:00:00.000Z', completionId: 'ev-1' }),
          task('Nettoyage', { progressBy: 'done', doneAt: null, completionId: null }),
          task('Signalisation', { progress: 40, progressBy: 'requalify' }),
        ],
      }),
    ],
  }),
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

const isolatedLtr = (text: string) => `\u2066${text}\u2069`;

describe('the whole planning, as a tree', () => {
  it('opens every level, one at a time, and says each lowest line’s state', async () => {
    api.onGet(PLAN).reply(200, { tasks: DEEP });
    await open();
    const phase = await screen.findByRole('button', { name: /^Chaussée/ });
    expect(phase.props.accessibilityState).toEqual({ expanded: false });
    expect(screen.queryByText('Couche de base')).toBeNull();
    await fireEvent.press(phase);
    expect(screen.getByRole('button', { name: /^Chaussée/ }).props.accessibilityState).toEqual({ expanded: true });
    // The third level opens too: the old tree stopped at two.
    await fireEvent.press(screen.getByRole('button', { name: /^Couche de base/ }));
    expect(screen.getByText(`Réalisé ${isolatedLtr('360.46 / 1200 t')}`)).toBeTruthy();
    // A unit of the schedule's own, as written.
    expect(screen.getByText(`Réalisé ${isolatedLtr('80 / 800 ml')}`)).toBeTruthy();
    expect(screen.getByText(/^Faite le/)).toBeTruthy();
    expect(screen.getByText('À faire')).toBeTruthy();
    expect(screen.getByText('À requalifier : 40 % saisi avant')).toBeTruthy();
    // Read aloud without the isolating marks.
    expect(screen.getByLabelText(/^Enrobés, sans dates, Réalisé 360\.46 \/ 1200 t, avancement 30 %$/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: /^Chaussée/ }));
    expect(screen.queryByText('Couche de base')).toBeNull();
  });

  it('opens and closes everything at once', async () => {
    api.onGet(PLAN).reply(200, { tasks: DEEP });
    await open();
    await screen.findByRole('button', { name: /^Chaussée/ });
    await fireEvent.press(screen.getByText('Tout déplier'));
    expect(screen.getByText('Signalisation')).toBeTruthy();
    await fireEvent.press(screen.getByText('Tout replier'));
    expect(screen.queryByText('Couche de base')).toBeNull();
    expect(screen.queryByText('Signalisation')).toBeNull();
  });

  it('speaks Arabic, the figures kept left to right', async () => {
    api.onGet(PLAN).reply(200, { tasks: DEEP });
    await open('ar');
    await screen.findByRole('button', { name: /^Chaussée/ });
    await fireEvent.press(screen.getByText('حِلّ الكل'));
    // The unit as the schedule writes it — never turned into the app's words, in Arabic either.
    expect(screen.getByText(`تعمل ${isolatedLtr('360.46 / 1200 t')}`)).toBeTruthy();
    expect(screen.getByText(`تعمل ${isolatedLtr('80 / 800 ml')}`)).toBeTruthy();
    expect(screen.queryByText(/طن/)).toBeNull();
    expect(screen.getByText('باقية')).toBeTruthy();
  });
});

describe('the tree’s rules', () => {
  it('opens every line with lines under it, at every level — never a lowest one', () => {
    expect(parentIds(DEEP)).toEqual(['Chaussée', 'Couche de base']);
    expect(parentIds([task('Seule')])).toEqual([]);
  });

  it('writes a quantity with two decimals at most, done over planned isolated left to right', () => {
    expect(quantity(360.456)).toBe('360.46');
    expect(quantity(80)).toBe('80');
    expect(doneOverPlanned({ planned: 10, done: 2.5, unit: 'x' }, 'm³')).toBe('\u20662.5 / 10 m³\u2069');
  });

  it('keeps done over planned on the phone — quantities and a unit, nothing else', () => {
    const kept = keptLine(task('Enrobés', { measure: { planned: 1200, done: 360, unit: 't' } }));
    expect(kept.measure).toEqual({ planned: 1200, done: 360, unit: 't' });
    expect(isKeptLine(kept)).toBe(true);
    expect(isKeptLine({ ...kept, measure: null })).toBe(true);
    expect(isKeptLine({ ...kept, measure: { planned: 1200, done: 360, unit: 't', unitPrice: 85 } })).toBe(false);
    expect(isKeptLine({ ...kept, measure: { planned: -1, done: 360, unit: 't' } })).toBe(false);
    expect(isKeptLine({ ...kept, measure: { planned: 1200, done: 360, unit: 'x'.repeat(21) } })).toBe(false);
  });
});
