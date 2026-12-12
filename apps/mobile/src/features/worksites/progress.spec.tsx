import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { useEffect } from 'react';
import MockAdapter from 'axios-mock-adapter';
import { ControlResult, Permission, PlanNodeLevel, STORAGE_QUOTA_EXCEEDED, type IMyWorksite, type IWorksitePlan, type IWorksiteTask } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { SessionProvider } from '@/features/session/session-provider';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { files, File, holdMoves } from '@/test/file-system';
import { holdPreparation, manipulator, picked, resetMocks, router } from '@/test/mocks';
import { pendingWrites, stopWrites, resumeWrites } from '@/shared/offline/outbox';
import { goOffline, goOnline } from '@/test/network';
import { largeTextProblems } from '@/test/large-text';
import { fillPhone } from '@/test/phone-full';
import { pressTwice } from '@/test/press-twice';
import { progressLines, stepped } from './model/progress';
import { isQueuedCheck, type QueuedCheck } from './offline/control-queue';
import { ControlQueueProvider, useControlQueue } from './offline/control-queue-provider';
import { keepChecks, readChecks } from './offline/control-storage';
import { ProgressScreen } from './ui/progress-screen';
import { WorksiteScreen } from './ui/worksite-screen';

// Today's screen, the box off: what it shows once on is in done.spec.tsx.
jest.mock('./done-ready', () => ({ DONE_READY: false }));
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
const PLAN_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/plan`;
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

/** The queue as the app holds it now. */
const probe: { queue?: ReturnType<typeof useControlQueue> } = {};
function Probe() {
  const value = useControlQueue();
  useEffect(() => {
    probe.queue = value;
  }, [value]);
  return null;
}

async function open(ui: React.ReactElement, permissions: Permission[] = FOREMAN, locale: string | null = null) {
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] }] });
  await render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          <ControlQueueProvider>
            <Probe />
            {ui}
          </ControlQueueProvider>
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
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    api.onPatch(progressOf('base')).reply(204);
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);

    expect(await screen.findByText('Chaussée › Couche de base')).toBeTruthy();
    // A line with lines under it takes its progress from them: not offered.
    expect(screen.queryByText('Chaussée')).toBeNull();
    expect(screen.getByText('Contrôle')).toBeTruthy();
    expect(screen.queryByText(/^Enregistrer/)).toBeNull();

    await fireEvent.press(screen.getAllByText('+10 %')[0]!);
    await fireEvent.press(screen.getAllByText('+10 %')[0]!);
    await fireEvent.press(screen.getByText('Enregistrer 60 %'));
    expect(await screen.findByText('Avancement enregistré.')).toBeTruthy();
    expect(patches()).toEqual([{ url: progressOf('base'), body: { progress: 60, previousProgress: 40 } }]);
    await waitFor(() => expect(plans()).toHaveLength(2));
    expect(screen.queryByText(/^Enregistrer/)).toBeNull();
    // Read aloud once, the line drawn anew from the plan read since or not.
    expect(await screen.findByText('60 %')).toBeTruthy();
    expect(announce.mock.calls).toEqual([['Avancement enregistré.']]);
    announce.mockRestore();
  });

  it('marks a task done, and can go back on a change before it is sent', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    api.onPatch(progressOf('base')).reply(204);
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    await screen.findByText('Chaussée › Couche de base');
    await fireEvent.press(screen.getByText('−10 %'));
    expect(screen.getByText('Enregistrer 30 %')).toBeTruthy();
    await fireEvent.press(screen.getByText('Annuler'));
    expect(screen.queryByText(/^Enregistrer/)).toBeNull();

    await fireEvent.press(screen.getByText('Terminée'));
    await fireEvent.press(screen.getByText('Enregistrer 100 %'));
    await waitFor(() => expect(patches()).toEqual([{ url: progressOf('base'), body: { progress: 100, previousProgress: 40 } }]));
  });

  it('is on: the routes of the box are served since #420', () => {
    expect(jest.requireActual<{ DONE_READY: boolean }>('./done-ready').DONE_READY).toBe(true);
  });

  it('keeps today’s screen while the box is off (DONE_READY false), even once the API says where progress comes from', async () => {
    api.onGet(PLAN_URL).reply(200, { tasks: [task('install', 'Installation de chantier', { progress: 40, progressBy: 'done', completionId: null, doneAt: null, doneByLabel: null })] });
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    await screen.findByText('Installation de chantier');
    // Neither the box nor nothing: the ± and « Terminée » stay until the box is on.
    expect(screen.getByText('+10 %')).toBeTruthy();
    expect(screen.getByText('Terminée')).toBeTruthy();
    expect(screen.queryByText('Marquer faite')).toBeNull();
  });

  it('never offers to enter a line whose progress comes from its quantities, nor a control — its result sets it', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    await screen.findByText('Chaussée › Enrobés');
    expect(screen.getByText('L’avancement d’un contrôle suit son résultat : il ne se saisit pas ici.')).toBeTruthy();
    // One line only to enter: the base course.
    expect(screen.getAllByText('+10 %')).toHaveLength(1);
    expect(screen.getByText('Avancement calculé à partir des quantités du métré : il ne se saisit pas ici.')).toBeTruthy();
  });

  it('says a refusal in its own words, and starts again from the plan read again', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    api.onPatch(progressOf('base')).reply(400, { message: 'x', errors: [{ field: 'progress', code: 'form.errors.progressFromQuantities', message: 'x' }] });
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    await fireEvent.press((await screen.findAllByText('+10 %'))[0]!);
    await fireEvent.press(screen.getByText('Enregistrer 50 %'));
    expect(await screen.findByText('Cette tâche prend son avancement des quantités du métré : rien n’a été changé.')).toBeTruthy();
    await waitFor(() => expect(plans()).toHaveLength(2));
  });

  it('says a percentage no longer entered by hand (410 manualRemoved) as final — never « no answer », which would have one try again', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    api.onPatch(progressOf('base')).reply(410, { message: 'x', errors: [{ field: 'progress', code: 'progress.errors.manualRemoved', message: 'x' }] });
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    await fireEvent.press((await screen.findAllByText('−10 %'))[0]!);
    await fireEvent.press(screen.getByText('Enregistrer 30 %'));
    expect(await screen.findByText(/ne se baisse plus à la main, rien n’a été changé/)).toBeTruthy();
    // On the line it was made on, under its buttons — never only at the top of a long list — and read aloud.
    const line = (name: string) => within(screen.getByText(name).parent!.parent!);
    expect(line('Chaussée › Couche de base').getByText(/ne se baisse plus à la main/)).toBeTruthy();
    expect(screen.getAllByText(/ne se baisse plus à la main/)).toHaveLength(1);
    expect(announce).toHaveBeenCalledWith(expect.stringMatching(/ne se baisse plus à la main/));
    expect(largeTextProblems()).toEqual([]);

    // The same again: said again.
    announce.mockClear();
    await fireEvent.press(screen.getAllByText('−10 %')[0]!);
    await fireEvent.press(screen.getByText(/^Enregistrer/));
    await waitFor(() => expect(announce).toHaveBeenCalledWith(expect.stringMatching(/ne se baisse plus à la main/)));
    announce.mockRestore();
    expect(screen.queryByText(/Pas de réponse/)).toBeNull();
  });

  it('a line gone from the plan read since: what became of it is still said', async () => {
    api.onGet(PLAN_URL).replyOnce(200, PLAN).onGet(PLAN_URL).reply(200, { tasks: [{ ...PLAN.tasks[0]!, children: PLAN.tasks[0]!.children.slice(1) }] });
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    api.onPatch(progressOf('base')).reply(204);
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    await fireEvent.press((await screen.findAllByText('+10 %'))[0]!);
    await fireEvent.press(screen.getByText('Enregistrer 50 %'));
    await waitFor(() => expect(screen.queryByText('Chaussée › Couche de base')).toBeNull());
    expect(screen.getByText('Avancement enregistré.')).toBeTruthy();
    expect(announce.mock.calls).toEqual([['Avancement enregistré.']]);
    announce.mockRestore();
  });

  it('writes nothing over a value changed elsewhere since it was read — says so, and shows the value now', async () => {
    const now = { tasks: [{ ...PLAN.tasks[0]!, children: [task('base', 'Couche de base', { progress: 70 }), ...PLAN.tasks[0]!.children.slice(1)] }] };
    api.onGet(PLAN_URL).replyOnce(200, PLAN).onGet(PLAN_URL).reply(200, now);
    api.onPatch(progressOf('base')).reply(409, { message: 'x', errors: [{ field: 'previousProgress', code: 'planning.errors.progressChanged', message: 'x' }] });
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    await fireEvent.press((await screen.findAllByText('+10 %'))[0]!);
    await fireEvent.press(screen.getByText('Enregistrer 50 %'));
    expect(await screen.findByText('Quelqu’un d’autre a changé cet avancement entre-temps : rien n’a été écrit. Voici la valeur actuelle, à revoir.')).toBeTruthy();
    // Sent with the value it was read at, and read again: the line starts from the value now.
    expect(patches()).toEqual([{ url: progressOf('base'), body: { progress: 50, previousProgress: 40 } }]);
    expect(await screen.findByText('70 %')).toBeTruthy();
    expect(screen.queryByText(/^Enregistrer/)).toBeNull();
  });

  it('says so when the line became a control since it was read — its checks set it now', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    api.onPatch(progressOf('base')).reply(400, { message: 'x', errors: [{ field: 'progress', code: 'planning.errors.controlByCheck', message: 'x' }] });
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    await fireEvent.press((await screen.findAllByText('+10 %'))[0]!);
    await fireEvent.press(screen.getByText('Enregistrer 50 %'));
    expect(await screen.findByText('L’avancement d’un contrôle suit son résultat : rien n’a été changé.')).toBeTruthy();
  });

  it('asks nothing of one who does not record progress there, and nothing offline', async () => {
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, [Permission.WORKSITE_READ]);
    expect(await screen.findByText('Vous ne saisissez pas l’avancement de ce chantier.')).toBeTruthy();
    expect(plans()).toEqual([]);
    await screen.unmount();

    // Offline, and no planning kept on the phone: nothing to enter, said so.
    goOffline();
    api.onGet(PLAN_URL).networkError();
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText('L’avancement se saisit en ligne : la valeur envoyée doit être celle que vous voyez.')).toBeTruthy();
    api.onGet(PLAN_URL).reply(200, PLAN);
    goOnline();
    await act(async () => undefined);
    expect(await screen.findByText('Chaussée › Couche de base')).toBeTruthy();
  });

  it('is opened from the worksite by whoever records progress there, and only by them', async () => {
    const worksite = { id: '00000000-0000-4000-8000-0000000007a7', code: 'RN7', name: 'RN7 nord', client: null, plannedStartDate: null, plannedEndDate: null, health: 'ok', progress: 40, plannedProgress: 40, delayDays: 0, phases: [], nextSteps: [], memberCount: 3 } as IMyWorksite;
    api.onGet(`${BASE}/my-worksites/00000000-0000-4000-8000-0000000007a7`).reply(200, worksite);
    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />);
    await fireEvent.press(await screen.findByText('Saisir l’avancement'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/progress', params: { worksite: '00000000-0000-4000-8000-0000000007a7' } });
    await screen.unmount();

    await open(<WorksiteScreen id="00000000-0000-4000-8000-0000000007a7" />, [Permission.WORKSITE_READ]);
    await screen.findByText('RN7 nord');
    expect(screen.queryByText('Saisir l’avancement')).toBeNull();
  });

  it('speaks Arabic', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />, FOREMAN, 'ar');
    await fireEvent.press((await screen.findAllByText('كمّلت'))[0]!);
    expect(screen.getByText('سجّل 100 %')).toBeTruthy();
  });
});

describe('the progress rules', () => {
  it('takes where progress comes from in progressBy once the API says it — the old flag only before', () => {
    const line = (more: Partial<IWorksiteTask>) => progressLines([task('t', 'Tâche', more)])[0]!.fromQuantities;
    expect(line({ progressBy: 'quantities' })).toBe(true);
    // progressBy decides: a stale old flag says nothing more.
    expect(line({ progressBy: 'done', progressFromQuantities: true })).toBe(false);
    expect(line({ progressBy: 'quantities', progressFromQuantities: false })).toBe(true);
    // An API that does not say progressBy yet: the old flag.
    expect(line({ progressFromQuantities: true })).toBe(true);
    expect(line({})).toBe(false);
  });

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

describe('the progress, offline (docs/24 §4)', () => {
  const KEPT_PLAN: IWorksitePlan = {
    tasks: [
      ...PLAN.tasks,
      task('compactage', 'Contrôle de compactage', {
        isControl: true,
        lastCheck: { result: ControlResult.REFUSED, checkedAt: '2026-12-05T09:30:00.000Z', checkedByLabel: 'Karim T.', comment: 'Densité insuffisante au PK 12.', photoCount: 2, clockAdjusted: false },
      }),
    ],
  };

  it('shows the planning kept for the planning screen: its lines, a check’s result and day — nobody named, nothing to enter but checks', async () => {
    api.onGet(PLAN_URL).reply(200, KEPT_PLAN);
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText(/le samedi 5 décembre 2026 à 10:30 par Karim T\./)).toBeTruthy();
    await screen.unmount();

    goOffline();
    api.onGet(PLAN_URL).networkError();
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText(/^Planning lu le /)).toBeTruthy();
    expect(screen.getByText('Chaussée › Couche de base')).toBeTruthy();
    // Its result and day, read from the phone: not who made it, not its comment, not its photos.
    expect(screen.getByText('Refusé le samedi 5 décembre 2026 à 10:30')).toBeTruthy();
    expect(screen.queryByText(/Karim/)).toBeNull();
    expect(screen.queryByText(/Densité/)).toBeNull();
    expect(screen.queryByText(/2 photos/)).toBeNull();
    // A line whose progress comes from its quantities still says so; no progress entered offline.
    expect(screen.getByText('Avancement calculé à partir des quantités du métré : il ne se saisit pas ici.')).toBeTruthy();
    expect(screen.queryByText('+10 %')).toBeNull();
    // A check can still be made, kept in its queue.
    expect(screen.getAllByText('Valider le contrôle').length).toBeGreaterThan(0);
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
  const FILES_URL = /\/worksites\/00000000-0000-4000-8000-0000000007a7\/files$/;
  const checks = () => api.history.post.filter((call) => CHECK_URL.test(call.url ?? '')).map((call) => JSON.parse(call.data));
  const uploads = () => api.history.post.filter((call) => FILES_URL.test(call.url ?? ''));
  const photo = async () => {
    picked.photos = [{ uri: 'file:///camera/a.jpg', name: 'a.jpg' }];
    files.set('file:///camera/a.jpg', { modificationTime: 0 });
    await fireEvent.press(screen.getByText('Prendre une photo'));
    await screen.findByLabelText('Photo 1');
  };
  const begin = async () => {
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    await fireEvent.press((await screen.findAllByText('Valider le contrôle'))[0]!);
  };
  beforeEach(() => {
    mockKeys = 0;
    files.clear();
  });

  it('shows the latest check of each control line, or that none was made', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    await open(<ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />);
    expect(await screen.findByText('Pas encore contrôlé.')).toBeTruthy();
    expect(screen.getByText('Refusé le samedi 5 décembre 2026 à 10:30 par Karim T.')).toBeTruthy();
    expect(screen.getByText('Densité insuffisante au PK 12.')).toBeTruthy();
    expect(screen.getByText('2 photos')).toBeTruthy();
  });

  /** The queue waits `retryDelay` after a failure: the clock moved on, the network back. */
  const later = async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 6_000);
    await act(async () => goOffline());
    await act(async () => goOnline());
  };
  afterEach(() => jest.restoreAllMocks());

  it('keeps a check with its photo on the phone — never without one — sends it, and reads the plan again', async () => {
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
    expect(await screen.findByText('Contrôle gardé sur le téléphone : il part dès que possible.')).toBeTruthy();
    await waitFor(() => expect(checks()).toHaveLength(1));
    expect(checks()[0]).toEqual({ result: 'accepted', comment: null, photoFileIds: ['11111111-1111-4111-8111-111111111111'], checkedAt: expect.stringMatching(/Z$/), clientId: expect.any(String) });
    expect((uploads()[0]!.data as FormData).get('kind')).toBe('control_photo');
    await waitFor(() => expect(plans()).toHaveLength(2));
    // Sent: its photo leaves the phone too.
    await waitFor(() => expect([...files.keys()]).toEqual([]));
  });

  it('left right after it is saved, its photo still being moved: the photo stays with it', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    await act(async () => goOffline());
    const letGo = holdMoves();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    await screen.unmount();
    letGo();
    await waitFor(() => expect([...files.keys()]).toEqual([expect.stringContaining('/chantia-photos/')]));
  });

  it('left right after it is saved, and the photo cannot be moved: no copy stays on the phone', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    await act(async () => goOffline());
    const letGo = holdMoves();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    await screen.unmount();
    letGo('refused');
    await waitFor(() => expect([...files.keys()]).toEqual([]));
  });

  it('a second photo that cannot be moved: the check is kept, says it is to be made again, and is never sent', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    picked.photos = [{ uri: 'file:///camera/b.jpg', name: 'b.jpg' }];
    files.set('file:///camera/b.jpg', { modificationTime: 0 });
    await fireEvent.press(screen.getByText('Prendre une photo'));
    await screen.findByLabelText('Photo 2');
    await act(async () => goOffline());
    const real = File.prototype.move;
    let moves = 0;
    const move = jest.spyOn(File.prototype, 'move').mockImplementation(function (this: File, target: File) {
      moves += 1;
      return moves === 1 ? real.call(this, target) : Promise.reject(new Error('disk is full'));
    });
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    expect(await screen.findByText(/^Une photo a quitté le téléphone avant l’envoi : refaites le contrôle/)).toBeTruthy();
    move.mockRestore();
    expect([...files.keys()]).toEqual([expect.stringContaining('/chantia-photos/u1/controls-')]);
    await act(async () => goOnline());
    expect([...uploads(), ...checks()]).toEqual([]);
    // Given up: the photo that was moved goes with it.
    await fireEvent.press(screen.getByText('Abandonner ce contrôle'));
    await waitFor(() => expect([...files.keys()]).toEqual([]));
  });

  it('left while its photo is made ready: no copy stays on the phone', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    await begin();
    const finish = holdPreparation();
    files.set('file:///camera/late.jpg', { modificationTime: 0 });
    picked.photos = [{ uri: 'file:///camera/late.jpg', name: 'late.jpg' }];
    await fireEvent.press(screen.getByText('Prendre une photo'));
    await waitFor(() => expect(manipulator.manipulateAsync).toHaveBeenCalledTimes(1));
    await screen.unmount();
    await act(async () => finish());
    await waitFor(() => expect([...files.keys()]).toEqual([]));
  });

  it('the company’s space full: the check and its photo stay, sent again on demand only — never offered without its proof', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    api.onPost(FILES_URL).replyOnce(409, { statusCode: 409, message: 'x', errors: [{ field: 'file', code: STORAGE_QUOTA_EXCEEDED, message: 'x' }] }).onPost(FILES_URL).reply(201, { id: '11111111-1111-4111-8111-111111111111' });
    api.onPost(CHECK_URL).reply(201, { id: 'c1' });
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    expect(await screen.findByText(/l’espace de l’entreprise pour les fichiers est plein/)).toBeTruthy();
    expect(screen.queryByText(/[Ss]ans/)).toBeNull();
    expect([...files.keys()]).toEqual([expect.stringContaining('/chantia-photos/u1/controls-')]);
    const { key } = (await readChecks('u1')).queue[0]!;
    await later();
    expect([uploads().length, checks().length]).toEqual([1, 0]);

    await fireEvent.press(screen.getByText('Réessayer'));
    await waitFor(() => expect(checks()).toEqual([expect.objectContaining({ clientId: key, photoFileIds: ['11111111-1111-4111-8111-111111111111'] })]));
    await waitFor(() => expect([...files.keys()]).toEqual([]));
  });

  it.each([
    ['refused for another reason', () => api.onPost(CHECK_URL).reply(400, {}), 'controls.errors.invalid'],
    ['sent without an answer', () => api.onPost(CHECK_URL).networkError(), undefined],
  ])('a check %s is not tried again as one held for lack of space', async (_what, answers, refused) => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    api.onPost(FILES_URL).reply(201, { id: '11111111-1111-4111-8111-111111111111' });
    answers();
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    await waitFor(() => expect(checks()).toHaveLength(1));
    const kept = async () => (await readChecks('u1')).queue[0]!;
    await waitFor(async () => expect(refused ?? (await kept()).attempts).toBe(refused ? (await kept()).refused : 1));
    const before = await kept();
    expect(screen.queryByText('Réessayer')).toBeNull();
    await act(async () => probe.queue!.retry(before.key));
    expect(await kept()).toEqual(before);
    expect(checks()).toHaveLength(1);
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

  it('pressed twice in the same instant: one check', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    await act(async () => goOffline());
    await pressTwice(screen.getByText('Enregistrer le contrôle'));
    expect(await screen.findByText('1 contrôle pas encore envoyé')).toBeTruthy();
    expect(pendingWrites()).toBe(1);
    // The photo moved once: no second check without its proof.
    expect(screen.queryByText(/n’a pas pu/)).toBeNull();
  });

  it('keeps a check made offline, says it waits, and sends it once online', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    api.onPost(FILES_URL).reply(201, { id: '11111111-1111-4111-8111-111111111111' });
    api.onPost(CHECK_URL).reply(201, { id: 'c1' });
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    await act(async () => goOffline());
    // Offline, the plan read stays: the check is still made — the progress waits for the network.
    expect(screen.queryByText('+10 %')).toBeNull();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    expect(await screen.findByText('1 contrôle pas encore envoyé')).toBeTruthy();
    expect(checks()).toEqual([]);
    expect(screen.getByText('Essai de plaque · Accepté')).toBeTruthy();
    await act(async () => goOnline());
    await waitFor(() => expect(checks()).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText(/pas encore envoyé/)).toBeNull());
  });

  it('the phone full: never « kept » — said to be in memory only', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    await act(async () => goOffline());
    const free = fillPhone();
    try {
      await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
      // Above the lines, and on the check's own row.
      await waitFor(() => expect(screen.getAllByText(/^Le téléphone n’a pas pu garder cette saisie/)).toHaveLength(2));
      expect((await screen.findAllByText(/^Le téléphone n’a pas pu garder cette saisie/)).length).toBeGreaterThan(0);
      expect(screen.queryByText(/ardé sur le téléphone/)).toBeNull();
    } finally {
      free();
    }
  });

  it('sends the same check under the same key after a server error, its photo not sent twice', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    api.onPost(FILES_URL).reply(201, { id: '11111111-1111-4111-8111-111111111111' });
    api.onPost(CHECK_URL).replyOnce(500, {}).onPost(CHECK_URL).reply(200, { id: 'c1' });
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    await waitFor(() => expect(checks()).toHaveLength(1));
    await later();
    await waitFor(() => expect(checks()).toHaveLength(2));
    // The very same check — its time, its words, its key: never another body under the same key.
    expect(checks()[1]).toEqual(checks()[0]);
    expect(uploads()).toHaveLength(1);
    await waitFor(() => expect(screen.queryByText(/pas encore envoyé/)).toBeNull());
  });

  it('says a check refused for lines added under its task since (409 taskHasChildren) on its row, and never sends it again', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    api.onPost(FILES_URL).reply(201, { id: '11111111-1111-4111-8111-111111111111' });
    api.onPost(CHECK_URL).reply(409, { message: 'x', errors: [{ field: 'taskId', code: 'form.errors.taskHasChildren', message: 'x' }] });
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    expect(await screen.findByText(/Des lignes ont été ajoutées sous cette tâche depuis le contrôle/)).toBeTruthy();
    await later();
    await later();
    expect(checks()).toHaveLength(1);
  });

  it('says a check whose task is gone (404) on its row — gone or out of reach, nothing recorded', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    api.onPost(FILES_URL).reply(201, { id: '11111111-1111-4111-8111-111111111111' });
    api.onPost(CHECK_URL).reply(404, { message: 'x' });
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    expect(await screen.findByText('Cette tâche n’existe plus, ou vous n’y avez plus accès : rien n’a été enregistré.')).toBeTruthy();
    await later();
    expect(checks()).toHaveLength(1);
  });

  it('sends the photos again when the API no longer has them, and goes under a new key when its key was taken', async () => {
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
    await waitFor(() => expect(checks()).toHaveLength(1));
    await later();
    await waitFor(() => expect(checks()).toHaveLength(3));
    expect(uploads()).toHaveLength(2);
    const keys = checks().map((check) => check.clientId);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it('sends the photos again, under the same key, when the API says they are another check’s (409 photoTaken)', async () => {
    // Since #299 the API answers so only when nothing was taken under the key: new photos, same key, is safe.
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    api.onPost(FILES_URL).replyOnce(201, { id: '11111111-1111-4111-8111-111111111111' }).onPost(FILES_URL).reply(201, { id: '22222222-2222-4222-8222-222222222222' });
    api
      .onPost(CHECK_URL)
      .replyOnce(409, { message: 'x', errors: [{ field: 'photoFileIds', code: 'controls.errors.photoTaken', message: 'x' }] })
      .onPost(CHECK_URL)
      .reply(201, { id: 'c1' });
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    await waitFor(() => expect(checks()).toHaveLength(1));
    await later();
    await waitFor(() => expect(checks()).toHaveLength(2));
    expect(uploads()).toHaveLength(2);
    expect(checks()[1]!.clientId).toBe(checks()[0]!.clientId);
    expect(checks()[1]!.photoFileIds).toEqual(['22222222-2222-4222-8222-222222222222']);
    await waitFor(() => expect(screen.queryByText(/pas encore envoyé/)).toBeNull());
  });

  it('cuts a photo going up when the account is being left — the check does not leave after it', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    let answer: (value: [number, object]) => void = () => undefined;
    api.onPost(FILES_URL).reply(() => new Promise((resolve) => (answer = resolve)));
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    await waitFor(() => expect(uploads()).toHaveLength(1));
    const signal = uploads()[0]!.signal as AbortSignal | undefined;
    expect(signal?.aborted).toBe(false);
    try {
      await act(async () => {
        stopWrites();
        answer([201, { id: '11111111-1111-4111-8111-111111111111' }]);
      });
      // The request itself is cut, not only what follows it.
      expect(signal?.aborted).toBe(true);
      expect(checks()).toEqual([]);
    } finally {
      resumeWrites();
    }
  });

  it('holds a check whose photo left the phone — never sent without its proof — until the person gives it up', async () => {
    api.onGet(PLAN_URL).reply(200, CONTROL_PLAN);
    await begin();
    await fireEvent.press(screen.getByText('Accepté'));
    await photo();
    await act(async () => goOffline());
    await fireEvent.press(screen.getByText('Enregistrer le contrôle'));
    await screen.findByText('1 contrôle pas encore envoyé');
    // iOS emptied its caches.
    files.clear();
    await act(async () => goOnline());
    expect(await screen.findByText('Une photo a quitté le téléphone avant l’envoi : refaites le contrôle, la photo en est la preuve.')).toBeTruthy();
    expect(checks()).toEqual([]);
    expect(uploads()).toEqual([]);
    await fireEvent.press(screen.getByText('Abandonner ce contrôle'));
    expect(screen.queryByText(/pas encore envoyé/)).toBeNull();
  });
});

describe('a check kept on the phone', () => {
  const NOW = Date.UTC(2026, 11, 7, 9);
  const kept = (more: Partial<QueuedCheck> = {}): QueuedCheck => ({
    key: '00000000-0000-4000-8000-000000000101',
    worksiteId: '00000000-0000-4000-8000-0000000007a7',
    taskId: 'plaque',
    taskLabel: 'Essai de plaque',
    result: ControlResult.ACCEPTED,
    comment: null,
    photos: [{ id: '00000000-0000-4000-8000-000000000201' }],
    checkedAt: '2026-12-07T09:00:00.000Z',
    queuedAt: NOW,
    attempts: 0,
    nextTryAt: NOW,
    ...more,
  });

  it('is read back only as this app writes it — the route’s rules included', () => {
    expect(isQueuedCheck(kept())).toBe(true);
    expect(isQueuedCheck(kept({ result: ControlResult.REFUSED, comment: 'Joint fissuré.' }))).toBe(true);
    // Refused for lines added under its task: read back, so it stays on its row — never sent again.
    expect(isQueuedCheck(kept({ refused: 'controls.errors.taskHasChildren' }))).toBe(true);
    expect(isQueuedCheck(kept({ result: ControlResult.REFUSED }))).toBe(false);
    expect(isQueuedCheck(kept({ result: ControlResult.REFUSED, comment: ' … ' }))).toBe(false);
    expect(isQueuedCheck(kept({ photos: [] }))).toBe(false);
    expect(isQueuedCheck(kept({ checkedAt: 'hier' }))).toBe(false);
    expect(isQueuedCheck(kept({ key: 'k-1' }))).toBe(false);
    expect(isQueuedCheck(kept({ refused: 'Texte libre' }))).toBe(false);
    expect(isQueuedCheck({ ...kept(), amount: 12 })).toBe(false);
  });

  it('goes past seven days, its photo with it, counted', async () => {
    files.set('file:///caches/chantia-photos/u1/controls-00000000-0000-4000-8000-000000000201.jpg', { modificationTime: NOW });
    await keepChecks('u1', [kept({ queuedAt: NOW - 8 * 86_400_000 })], NOW);
    const read = await readChecks('u1', NOW);
    expect(read.queue).toEqual([]);
    expect(read.dropped).toBe(1);
    expect([...files.keys()]).toEqual([]);
  });
});

