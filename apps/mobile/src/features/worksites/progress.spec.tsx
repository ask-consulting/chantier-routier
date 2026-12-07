import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { Permission, PlanNodeLevel, type IMyWorksite, type IWorksitePlan, type IWorksiteTask } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { SessionProvider } from '@/features/session/session-provider';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks, router } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { progressLines, stepped } from './model/progress';
import { ProgressScreen } from './ui/progress-screen';
import { WorksiteScreen } from './ui/worksite-screen';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const task = (id: string, label: string, more: Partial<IWorksiteTask> = {}): IWorksiteTask => ({
  id,
  level: PlanNodeLevel.TASK,
  label,
  isControl: false,
  plannedStart: null,
  plannedEnd: null,
  progress: 0,
  children: [],
  ...more,
});
const PLAN: IWorksitePlan = {
  tasks: [
    task('lot', 'Chaussée', {
      level: PlanNodeLevel.PHASE,
      progress: 45,
      children: [
        task('base', 'Couche de base', { progress: 40 }),
        task('plaque', 'Essai de plaque', { isControl: true }),
        task('enrobe', 'Enrobés', { progress: 30, progressFromQuantities: true }),
      ],
    }),
  ],
};
const PLAN_URL = `${BASE}/worksites/rn7/plan`;
const progressOf = (id: string) => `${BASE}/worksite-tasks/${id}/progress`;
const FOREMAN = [Permission.WORKSITE_READ, Permission.PROGRESS_RECORD];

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
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

async function open(ui: React.ReactElement, permissions: Permission[] = FOREMAN, locale: string | null = null) {
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: ['rn7'] }] });
  await render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          {ui}
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const plans = () => api.history.get.filter((call) => `${BASE}${call.url}` === PLAN_URL || call.url === PLAN_URL);
const patches = () => api.history.patch.map((call) => ({ url: call.url?.startsWith('http') ? call.url : `${BASE}${call.url}`, body: JSON.parse(call.data) }));

describe('the progress of a worksite’s tasks', () => {
  it('enters a lowest line’s progress, sends the value shown, and reads the plan again', async () => {
    api.onGet(PLAN_URL).replyOnce(200, PLAN).onGet(PLAN_URL).reply(200, { tasks: [{ ...PLAN.tasks[0]!, children: [task('base', 'Couche de base', { progress: 60 }), ...PLAN.tasks[0]!.children.slice(1)] }] });
    api.onPatch(progressOf('base')).reply(204);
    await open(<ProgressScreen worksiteId="rn7" />);

    expect(await screen.findByText('Chaussée › Couche de base')).toBeTruthy();
    // A line with lines under it takes its progress from them: not offered.
    expect(screen.queryByText('Chaussée')).toBeNull();
    expect(screen.getByText('Contrôle')).toBeTruthy();
    expect(screen.queryByText(/^Enregistrer/)).toBeNull();

    await fireEvent.press(screen.getAllByText('+10 %')[0]!);
    await fireEvent.press(screen.getAllByText('+10 %')[0]!);
    await fireEvent.press(screen.getByText('Enregistrer 60 %'));
    expect(await screen.findByText('Avancement enregistré.')).toBeTruthy();
    expect(patches()).toEqual([{ url: progressOf('base'), body: { progress: 60 } }]);
    await waitFor(() => expect(plans()).toHaveLength(2));
    expect(screen.queryByText(/^Enregistrer/)).toBeNull();
  });

  it('marks a task done, and can go back on a change before it is sent', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    api.onPatch(progressOf('base')).reply(204);
    await open(<ProgressScreen worksiteId="rn7" />);
    await screen.findByText('Chaussée › Couche de base');
    await fireEvent.press(screen.getByText('−10 %'));
    expect(screen.getByText('Enregistrer 30 %')).toBeTruthy();
    await fireEvent.press(screen.getByText('Annuler'));
    expect(screen.queryByText(/^Enregistrer/)).toBeNull();

    await fireEvent.press(screen.getByText('Terminée'));
    await fireEvent.press(screen.getByText('Enregistrer 100 %'));
    await waitFor(() => expect(patches()).toEqual([{ url: progressOf('base'), body: { progress: 100 } }]));
  });

  it('never offers to enter a line whose progress comes from its quantities, nor a control — its result sets it', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    await open(<ProgressScreen worksiteId="rn7" />);
    await screen.findByText('Chaussée › Enrobés');
    expect(screen.getByText('L’avancement d’un contrôle suit son résultat : il ne se saisit pas ici.')).toBeTruthy();
    // One line only to enter: the base course.
    expect(screen.getAllByText('+10 %')).toHaveLength(1);
    expect(screen.getByText('Avancement calculé à partir des quantités du métré : il ne se saisit pas ici.')).toBeTruthy();
  });

  it('says a refusal in its own words, and starts again from the plan read again', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    api.onPatch(progressOf('base')).reply(400, { message: 'x', errors: [{ field: 'progress', code: 'form.errors.progressFromQuantities', message: 'x' }] });
    await open(<ProgressScreen worksiteId="rn7" />);
    await fireEvent.press((await screen.findAllByText('+10 %'))[0]!);
    await fireEvent.press(screen.getByText('Enregistrer 50 %'));
    expect(await screen.findByText('Cette tâche prend son avancement des quantités du métré : rien n’a été changé.')).toBeTruthy();
    await waitFor(() => expect(plans()).toHaveLength(2));
  });

  it('asks nothing of one who does not record progress there, and nothing offline', async () => {
    await open(<ProgressScreen worksiteId="rn7" />, [Permission.WORKSITE_READ]);
    expect(await screen.findByText('Vous ne saisissez pas l’avancement de ce chantier.')).toBeTruthy();
    expect(plans()).toEqual([]);
    await screen.unmount();

    goOffline();
    api.onGet(PLAN_URL).reply(200, PLAN);
    await open(<ProgressScreen worksiteId="rn7" />);
    expect(await screen.findByText('L’avancement se saisit en ligne : la valeur envoyée doit être celle que vous voyez.')).toBeTruthy();
    expect(plans()).toEqual([]);
    goOnline();
    await act(async () => undefined);
    expect(await screen.findByText('Chaussée › Couche de base')).toBeTruthy();
  });

  it('is opened from the worksite by whoever records progress there, and only by them', async () => {
    const worksite = { id: 'rn7', code: 'RN7', name: 'RN7 nord', client: null, plannedStartDate: null, plannedEndDate: null, health: 'ok', progress: 40, plannedProgress: 40, delayDays: 0, phases: [], nextSteps: [], memberCount: 3 } as IMyWorksite;
    api.onGet(`${BASE}/my-worksites/rn7`).reply(200, worksite);
    await open(<WorksiteScreen id="rn7" />);
    await fireEvent.press(await screen.findByText('Saisir l’avancement'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/progress', params: { worksite: 'rn7' } });
    await screen.unmount();

    await open(<WorksiteScreen id="rn7" />, [Permission.WORKSITE_READ]);
    await screen.findByText('RN7 nord');
    expect(screen.queryByText('Saisir l’avancement')).toBeNull();
  });

  it('speaks Arabic', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    await open(<ProgressScreen worksiteId="rn7" />, FOREMAN, 'ar');
    await fireEvent.press((await screen.findAllByText('منتهية'))[0]!);
    expect(screen.getByText('حفظ 100 %')).toBeTruthy();
  });
});

describe('the progress rules', () => {
  it('offers the lowest lines only, named with those above, and keeps a step within 0–100', () => {
    expect(progressLines(PLAN.tasks).map((line) => [line.label, line.fromQuantities])).toEqual([
      ['Chaussée › Couche de base', false],
      ['Chaussée › Essai de plaque', false],
      ['Chaussée › Enrobés', true],
    ]);
    expect(stepped(95, 10)).toBe(100);
    expect(stepped(5, -10)).toBe(0);
  });
});
