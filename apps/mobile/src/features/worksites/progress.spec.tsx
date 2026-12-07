import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { ControlResult, Permission, PlanNodeLevel, type IMyWorksite, type IWorksitePlan, type IWorksiteTask } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { SessionProvider } from '@/features/session/session-provider';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { files } from '@/test/file-system';
import { picked, resetMocks, router } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { progressLines, stepped } from './model/progress';
import { ProgressScreen } from './ui/progress-screen';
import { WorksiteScreen } from './ui/worksite-screen';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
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

  it('says so when the line became a control since it was read — its checks set it now', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    api.onPatch(progressOf('base')).reply(400, { message: 'x', errors: [{ field: 'progress', code: 'planning.errors.controlByCheck', message: 'x' }] });
    await open(<ProgressScreen worksiteId="rn7" />);
    await fireEvent.press((await screen.findAllByText('+10 %'))[0]!);
    await fireEvent.press(screen.getByText('Enregistrer 50 %'));
    expect(await screen.findByText('L’avancement d’un contrôle suit son résultat : rien n’a été changé.')).toBeTruthy();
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

describe('a control, checked on the site', () => {
  const CONTROL_PLAN: IWorksitePlan = {
    tasks: [
      task('plaque', 'Essai de plaque', { isControl: true, lastCheck: null }),
      task('compactage', 'Contrôle de compactage', {
        isControl: true,
        lastCheck: { result: ControlResult.REFUSED, checkedAt: '2026-12-05T09:30:00.000Z', checkedByLabel: 'Karim T.', comment: 'Densité insuffisante au PK 12.', photoCount: 2, clockAdjusted: false },
      }),
    ],
  };
  const CHECK_URL = /\/worksite-tasks\/plaque\/control-checks$/;
  const FILES_URL = /\/worksites\/rn7\/files$/;
  const checks = () => api.history.post.filter((call) => CHECK_URL.test(call.url ?? '')).map((call) => JSON.parse(call.data));
  const uploads = () => api.history.post.filter((call) => FILES_URL.test(call.url ?? ''));
  const photo = async () => {
    picked.photos = [{ uri: 'file:///camera/a.jpg', name: 'a.jpg' }];
    files.set('file:///camera/a.jpg', { modificationTime: 0 });
    await fireEvent.press(screen.getByText('Prendre une photo'));
    await screen.findByLabelText('Photo 1');
  };
  const begin = async () => {
    await open(<ProgressScreen worksiteId="rn7" />);
    await fireEvent.press((await screen.findAllByText('Valider le contrôle'))[0]!);
  };
  beforeEach(() => {
    mockKeys = 0;
    files.clear();
  });

  it('shows the latest check of each control line, or that none was made', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    await open(<ProgressScreen worksiteId="rn7" />);
    expect(await screen.findByText('Pas encore contrôlé.')).toBeTruthy();
    expect(screen.getByText('Refusé le samedi 5 décembre 2026 à 10:30 par Karim T.')).toBeTruthy();
    expect(screen.getByText('Densité insuffisante au PK 12.')).toBeTruthy();
    expect(screen.getByText('2 photos')).toBeTruthy();
  });

  it('records a check with its photo — never without one — and reads the plan again', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    api.onPost(FILES_URL).reply(201, { id: '11111111-1111-4111-8111-111111111111' });
    api.onPost(CHECK_URL).reply(201, { id: 'c1' });
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    expect(screen.getByText('Au moins une photo : c’est la preuve du contrôle.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    expect(checks()).toEqual([]);

    await photo();
    // The camera's original, with its EXIF, is gone once prepared.
    expect(files.has('file:///camera/a.jpg')).toBe(false);
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    expect(await screen.findByText('Contrôle enregistré.')).toBeTruthy();
    expect(checks()).toEqual([
      { result: 'accepted', comment: null, photoFileIds: ['11111111-1111-4111-8111-111111111111'], checkedAt: expect.stringMatching(/Z$/), clientId: '00000000-0000-4000-8000-000000000001' },
    ]);
    expect((uploads()[0]!.data as FormData).get('kind')).toBe('control_photo');
    await waitFor(() => expect(plans()).toHaveLength(2));
    // Sent: the prepared photo leaves the phone too.
    expect([...files.keys()]).toEqual([]);
  });

  it('refuses only with a reason that says something', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    api.onPost(FILES_URL).reply(201, { id: '11111111-1111-4111-8111-111111111111' });
    api.onPost(CHECK_URL).reply(201, { id: 'c1' });
    await begin();
    await fireEvent.press(screen.getByText('Refusé'));
    await photo();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    await fireEvent.changeText(screen.getByLabelText('Commentaire'), ' … ');
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    expect(checks()).toEqual([]);

    await fireEvent.changeText(screen.getByLabelText('Commentaire'), ' Joint fissuré. ');
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    await waitFor(() => expect(checks()).toHaveLength(1));
    expect(checks()[0]).toMatchObject({ result: 'refused', comment: 'Joint fissuré.' });
  });

  it('sends the same check under the same key after a lost answer, its photo not sent twice', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    api.onPost(FILES_URL).reply(201, { id: '11111111-1111-4111-8111-111111111111' });
    api.onPost(CHECK_URL).networkErrorOnce().onPost(CHECK_URL).reply(200, { id: 'c1' });
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    expect(await screen.findByText('Pas de réponse : réessayez une fois en ligne. Le contrôle ne sera pas enregistré deux fois.')).toBeTruthy();
    // Sent once without an answer: the check is fixed — changed now, it would be another body under the same key.
    await fireEvent.press(screen.getByText('Refusé'));
    await fireEvent.changeText(screen.getByLabelText('Commentaire'), 'Autre chose.');
    // What is shown is what goes: nothing changed on screen either.
    expect(screen.getByLabelText('Commentaire').props.value).toBe('');
    expect(screen.getByRole('button', { name: 'Accepté' }).props.accessibilityState).toMatchObject({ selected: true });
    // A minute later: still the time of the first send.
    const RealDate = Date;
    globalThis.Date = class extends RealDate {
      constructor(...args: ConstructorParameters<DateConstructor>) {
        super(...((args.length > 0 ? args : [RealDate.now() + 60_000]) as [number]));
      }
    } as DateConstructor;
    try {
      await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
      expect(await screen.findByText('Contrôle enregistré.')).toBeTruthy();
    } finally {
      globalThis.Date = RealDate;
    }
    expect(checks()).toHaveLength(2);
    expect(checks()[1]).toEqual(checks()[0]);
    expect(checks()[0]).toMatchObject({ result: 'accepted', comment: null, clientId: '00000000-0000-4000-8000-000000000001' });
    expect(uploads()).toHaveLength(1);
  });

  it('sends the photos again when the API no longer has them, and starts under a new key when its key was taken', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    api.onPost(FILES_URL).reply(201, { id: '11111111-1111-4111-8111-111111111111' });
    api
      .onPost(CHECK_URL)
      .replyOnce(400, { message: 'x', errors: [{ field: 'photoFileIds', code: 'controls.errors.photoGone', message: 'x' }] })
      .onPost(CHECK_URL)
      .replyOnce(409, { message: 'x', errors: [{ field: 'clientId', code: 'controls.errors.clientIdTaken', message: 'x' }] })
      .onPost(CHECK_URL)
      .reply(201, { id: 'c1' });
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    expect(await screen.findByText(/Les photos n’ont pas été prises par le serveur/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    expect(await screen.findByText(/Ce contrôle a été refusé tel quel/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    expect(await screen.findByText('Contrôle enregistré.')).toBeTruthy();
    expect(uploads()).toHaveLength(3);
    expect(checks().map((check) => check.clientId)).toEqual([
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
    ]);
  });
});
