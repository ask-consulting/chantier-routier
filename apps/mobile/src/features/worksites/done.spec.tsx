import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { ApiError, Locale, Permission, PLAN_EDIT_ERRORS, PlanNodeLevel, PROGRESS_ERRORS, PROGRESS_REASON_MAX, type IWorksitePlan, type IWorksiteTask } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { SessionProvider } from '@/features/session/session-provider';
import { isKeptLine, keptLine } from '@/features/planning/storage';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { pendingWrites } from '@/shared/offline/outbox';
import { pressTwice } from '@/test/press-twice';
import { DONE_REFUSALS, isQueuedDone, outcomeOf, type QueuedDone } from './offline/done-queue';
import { translate } from '@/shared/i18n/i18n';
import { DoneQueueProvider } from './offline/done-queue-provider';
import { readDoneQueue } from './offline/done-storage';
import { ControlQueueProvider } from './offline/control-queue-provider';
import { ProgressScreen } from './ui/progress-screen';
import { reopenError } from './model/progress';

jest.mock('./done-ready', () => ({ DONE_READY: true }));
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
const NOT_DONE = task('install', 'Installation de chantier', { progressBy: 'done', completionId: 'ev-1', doneAt: null, doneByLabel: null });
const PLAN: IWorksitePlan = {
  tasks: [
    NOT_DONE,
    task('reprise', 'Signalisation', { progress: 40, progressBy: 'requalify', completionId: null, doneAt: null, doneByLabel: null }),
    task('enrobe', 'Enrobés', { progress: 30, progressBy: 'quantities', measure: { planned: 100, done: 30, unit: 't' }, completionId: null, doneAt: null, doneByLabel: null }),
  ],
};
const DONE = (doneByLabel: string | null | undefined): IWorksitePlan => ({
  tasks: [{ ...NOT_DONE, progress: 100, completionId: 'ev-2', doneAt: '2026-12-07T10:00:00.000Z', doneByLabel }, ...PLAN.tasks.slice(1)],
});
const PLAN_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/plan`;
const DONE_URL = `${BASE}/worksite-tasks/install/done`;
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
afterEach(async () => {
  api.restore();
  renewals.restore();
  jest.restoreAllMocks();
});

type Access = { permissions: Permission[]; worksiteIds: string[] };
async function open(locale: string | null = null, more: Access[] = []) {
  const accesses = [{ permissions: FOREMAN, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] }, ...more].map((access, at) => ({ profileId: `p${at}`, profileName: 'Chef', allWorksites: false, ...access }));
  api.onGet(`${BASE}/me/access`).reply(200, { accesses });
  await render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          <ControlQueueProvider>
            <DoneQueueProvider>
              <ProgressScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />
            </DoneQueueProvider>
          </ControlQueueProvider>
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const marks = () => api.history.post.filter((call) => call.url === DONE_URL || `${BASE}${call.url}` === DONE_URL).map((call) => JSON.parse(call.data));
const later = async () => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 6_000);
  await act(async () => goOffline());
  await act(async () => goOnline());
};
const isolated = (name: string) => `\u2068${name}\u2069`;

describe('the box « faite » (docs/27)', () => {
  it('asks first, then marks through the queue with the latest event read, and reads the plan again', async () => {
    api.onGet(PLAN_URL).replyOnce(200, PLAN).onGet(PLAN_URL).reply(200, DONE('Amel B.'));
    api.onPost(DONE_URL).reply(201);
    await open();
    await fireEvent.press(await screen.findByLabelText('Marquer faite : Installation de chantier'));
    expect(screen.getByText(`Confirmer que ${isolated('Installation de chantier')} est faite ? Pour revenir en arrière, il faudra demander à votre supérieur.`)).toBeTruthy();
    expect(marks()).toEqual([]);
    await fireEvent.press(screen.getByLabelText('Marquer faite : Installation de chantier'));
    await waitFor(() => expect(marks()).toEqual([{ clientId: '00000000-0000-4000-8000-000000000001', basedOn: 'ev-1' }]));
    expect(await screen.findByText(`Faite le lundi 7 décembre 2026 par ${isolated('Amel B.')}`)).toBeTruthy();
    // Done: nothing to mark again, and never unmarked here.
    expect(screen.queryByLabelText('Marquer faite : Installation de chantier')).toBeNull();
  });

  it('sends nothing when the person says « pas maintenant »', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    await open();
    await fireEvent.press(await screen.findByLabelText('Marquer faite : Installation de chantier'));
    await fireEvent.press(screen.getByText('Pas maintenant'));
    expect(screen.getByLabelText('Marquer faite : Installation de chantier')).toBeTruthy();
    expect(marks()).toEqual([]);
  });

  it('requalifies a percentage entered before by marking it done (docs/27, « La reprise »), its old value read only', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    api.onPost(`${BASE}/worksite-tasks/reprise/done`).reply(201);
    await open();
    expect(await screen.findByText(/Pourcentage saisi avant/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Marquer faite : Signalisation'));
    await fireEvent.press(screen.getByLabelText('Marquer faite : Signalisation'));
    await waitFor(() => expect(api.history.post.filter((call) => call.url?.endsWith('/worksite-tasks/reprise/done')).map((call) => JSON.parse(call.data))).toEqual([{ clientId: expect.any(String), basedOn: null }]));
  });

  it('offers no percentage to enter any more: a requalified one is read only, a measured one comes from its quantities', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    await open();
    await screen.findByText('Installation de chantier');
    expect(screen.queryByText('+10 %')).toBeNull();
    expect(screen.queryByText('Terminée')).toBeNull();
    expect(screen.getByText(/Pourcentage saisi avant/)).toBeTruthy();
    expect(screen.getByText(/calculé à partir des quantités/)).toBeTruthy();
    // The box for the one to mark and the one to requalify; none for the measured one.
    expect(screen.getAllByText('Marquer faite')).toHaveLength(2);
  });

  it('says what a measured task’s quantities say, read only — online and from the plan kept offline', async () => {
    // A task's own quantity (docs/27): the plan says it like any measure, its number never in it.
    api.onGet(PLAN_URL).reply(200, PLAN);
    await open();
    expect(await screen.findByText('Réalisé \u206630 / 100 t\u2069')).toBeTruthy();
    expect(screen.queryByText(/task:/)).toBeNull();
    // Only the measured one: the one to mark and the one to requalify have none.
    expect(screen.getAllByText(/^Réalisé /)).toHaveLength(1);
    await screen.unmount();

    goOffline();
    api.onGet(PLAN_URL).networkError();
    await open();
    expect(await screen.findByText('Réalisé \u206630 / 100 t\u2069')).toBeTruthy();
    expect(screen.queryByText('+10 %')).toBeNull();
  });

  it('confirmed by two presses in the same instant: one mark', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    await open();
    await fireEvent.press(await screen.findByLabelText('Marquer faite : Installation de chantier'));
    await act(async () => goOffline());
    await pressTwice(screen.getByLabelText('Marquer faite : Installation de chantier'));
    expect(await screen.findByText('Marquée faite : en attente d’envoi.')).toBeTruthy();
    expect(pendingWrites()).toBe(1);
    await screen.unmount();
  });

  it('keeps a mark made offline, says it waits, and sends it once online', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    api.onPost(DONE_URL).reply(201);
    await open();
    await screen.findByText('Installation de chantier');
    await act(async () => goOffline());
    await fireEvent.press(screen.getByLabelText('Marquer faite : Installation de chantier'));
    await fireEvent.press(screen.getByLabelText('Marquer faite : Installation de chantier'));
    expect(await screen.findByText('Marquée faite : en attente d’envoi.')).toBeTruthy();
    expect(marks()).toEqual([]);
    await act(async () => goOnline());
    await waitFor(() => expect(marks()).toHaveLength(1));
  });

  it('sends the same mark under the same key after a server error', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    api.onPost(DONE_URL).replyOnce(503).onPost(DONE_URL).reply(200);
    await open();
    await fireEvent.press(await screen.findByLabelText('Marquer faite : Installation de chantier'));
    await fireEvent.press(screen.getByLabelText('Marquer faite : Installation de chantier'));
    await waitFor(() => expect(marks()).toHaveLength(1));
    await later();
    await waitFor(() => expect(marks()).toHaveLength(2));
    expect(marks()[1]).toEqual(marks()[0]);
  });

  it('keeps a mark refused for a change meanwhile (409 doneChanged) as refused, and never sends it again', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    api.onPost(DONE_URL).reply(409, { message: 'x', errors: [{ field: 'basedOn', code: PROGRESS_ERRORS.doneChanged, message: 'x', params: { byLabel: 'Karim T.', kind: 'reopened' } }] });
    await open();
    await fireEvent.press(await screen.findByLabelText('Marquer faite : Installation de chantier'));
    await fireEvent.press(screen.getByLabelText('Marquer faite : Installation de chantier'));
    await waitFor(async () => expect((await readDoneQueue('u1')).queue.map((entry) => entry.refused)).toEqual(['doneChanged']));
    await later();
    await later();
    expect(marks()).toHaveLength(1);
  });

  it('says a mark taken over from before in the reader’s language — never a word from the API', async () => {
    api.onGet(PLAN_URL).reply(200, DONE(null));
    await open('ar');
    expect(await screen.findByText(/استرجاع/)).toBeTruthy();
    expect(screen.queryByText(/Reprise/)).toBeNull();
  });
});

describe('a line marked done meanwhile (410 manualRemoved)', () => {
  it('says the line is marked done, writes nothing, and reads the plan again — the box shown in place of ±', async () => {
    // Read before the box was served: no `progressBy`, the ± offered.
    const before: IWorksitePlan = { tasks: [task('install', 'Installation de chantier', { progress: 40 })] };
    api.onGet(PLAN_URL).replyOnce(200, before).onGet(PLAN_URL).reply(200, DONE('Hedi Jaziri'));
    api.onPatch(`${BASE}/worksite-tasks/install/progress`).reply(410, { message: 'x', errors: [{ field: 'progress', code: PROGRESS_ERRORS.manualRemoved, message: 'x' }] });
    await open();
    await fireEvent.press(await screen.findByText('−10 %'));
    await fireEvent.press(screen.getByText('Enregistrer 30 %'));
    expect(await screen.findByText('Cette ligne est marquée faite : son avancement ne se baisse plus à la main, rien n’a été changé. Pour la reprendre, il faut la rouvrir, avec un motif.')).toBeTruthy();
    expect(screen.queryByText(/Pas de réponse/)).toBeNull();
    // Read again: the line is done now, its box shown, no ± left to try again with.
    expect(await screen.findByText(/^Faite le/)).toBeTruthy();
    expect(screen.queryByText('−10 %')).toBeNull();
  });
});

describe('a mark kept on the phone', () => {
  const entry: QueuedDone = { key: '00000000-0000-4000-8000-000000000009', worksiteId: '00000000-0000-4000-8000-0000000007a7', taskId: 'install', taskLabel: 'Installation', basedOn: null, queuedAt: 1, attempts: 0, nextTryAt: 1 };

  it('is read back only as this app writes it', () => {
    expect(isQueuedDone(entry)).toBe(true);
    expect(isQueuedDone({ ...entry, basedOn: 'ev-1', refused: 'doneChanged' })).toBe(true);
    expect(isQueuedDone({ ...entry, amount: 12 })).toBe(false);
    expect(isQueuedDone({ ...entry, basedOn: 'ev 1/../x' })).toBe(false);
    expect(isQueuedDone({ ...entry, key: 'not-a-key' })).toBe(false);
    expect(isQueuedDone({ ...entry, refused: 'whatever' })).toBe(false);
  });

  it('is sent again when unanswered, kept for the account on a 401, refused for good otherwise', () => {
    expect(outcomeOf(new Error('network'))).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(503, 'x'))).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(401, 'x'))).toEqual({ kind: 'session' });
    expect(outcomeOf(new ApiError(409, 'x', [{ field: 'basedOn', code: PROGRESS_ERRORS.doneChanged, message: 'x' }]))).toEqual({ kind: 'refused', reason: 'doneChanged' });
    expect(outcomeOf(new ApiError(400, 'x', [{ field: 'taskId', code: PROGRESS_ERRORS.measured, message: 'x' }]))).toEqual({ kind: 'refused', reason: 'measured' });
    expect(outcomeOf(new ApiError(404, 'x'))).toEqual({ kind: 'refused', reason: 'notYours' });
  });
});

describe('the box’s history (docs/27)', () => {
  const HISTORY_URL = `${BASE}/worksite-tasks/install/completions`;
  const EVENTS = [
    { id: 'ev-2', kind: 'done', at: '2026-12-07T10:00:00.000Z', byLabel: 'Amel B.', reason: null },
    { id: 'ev-1', kind: 'reopened', at: '2026-12-06T15:30:00.000Z', byLabel: 'Sami K.', reason: 'Bordures à reprendre' },
    { id: 'ev-0', kind: 'done', at: '2026-12-05T08:00:00.000Z', byLabel: null, reason: null },
  ];
  const reads = () => api.history.get.filter((call) => call.url === HISTORY_URL || `${BASE}${call.url}` === HISTORY_URL).length;

  it('is read when asked for, the most recent first: who, when, and why it was reopened', async () => {
    api.onGet(PLAN_URL).reply(200, DONE('Amel B.'));
    api.onGet(HISTORY_URL).reply(200, EVENTS);
    await open();
    const toggle = await screen.findByLabelText('Historique : Installation de chantier');
    expect(reads()).toBe(0);
    await fireEvent.press(toggle);
    expect(await screen.findByText(`Faite par ${isolated('Amel B.')}, le lundi 7 décembre 2026 à 11:00`)).toBeTruthy();
    expect(screen.getByText(`Rouverte par ${isolated('Sami K.')}, le dimanche 6 décembre 2026 à 16:30`)).toBeTruthy();
    expect(screen.getByText(isolated('Bordures à reprendre'))).toBeTruthy();
    // `null`: taken over from a percentage entered before, said in the reader's words.
    expect(screen.getByText(`Faite par ${isolated('Reprise')}, le samedi 5 décembre 2026 à 09:00`)).toBeTruthy();
    expect(screen.getByLabelText('Historique : Installation de chantier').props.accessibilityState).toMatchObject({ expanded: true });
    await fireEvent.press(screen.getByLabelText('Historique : Installation de chantier'));
    expect(screen.queryByText(isolated('Bordures à reprendre'))).toBeNull();
  });

  it('is said in tounsi', async () => {
    api.onGet(PLAN_URL).reply(200, DONE('Amel B.'));
    api.onGet(HISTORY_URL).reply(200, EVENTS);
    await open('ar');
    await fireEvent.press(await screen.findByLabelText('التاريخ: Installation de chantier'));
    expect(await screen.findByText(new RegExp(`^${isolated('Sami K.')} عاود حلّها، نهار .+ على .+$`))).toBeTruthy();
    expect(screen.getByText(new RegExp(`^${isolated('استرجاع')} علّمها كمّلت، نهار`))).toBeTruthy();
  });

  it.each([
    ['fr', 'Historique : Installation de chantier', /^Faite le lundi 7 décembre 2026 à 11:00$/, /^Rouverte le dimanche 6 décembre 2026 à 16:30$/, /par|Reprise/],
    ['ar', 'التاريخ: Installation de chantier', /^كمّلت نهار .+ على .+$/, /^تحلّت من جديد نهار .+ على .+$/, /استرجاع|undefined/],
  ] as const)('without names nor reasons, as an outside account is answered (%s): the dates alone, never « taken over »', async (locale, toggle, done, reopened, never) => {
    api.onGet(PLAN_URL).reply(200, DONE(undefined));
    api.onGet(HISTORY_URL).reply(200, EVENTS.slice(0, 2).map(({ id, kind, at }) => ({ id, kind, at })));
    await open(locale);
    await fireEvent.press(await screen.findByLabelText(toggle));
    expect(await screen.findByText(done)).toBeTruthy();
    expect(screen.getByText(reopened)).toBeTruthy();
    for (const line of [done, reopened]) {
      expect(screen.getByText(line).props.children).not.toMatch(never);
    }
  });

  it('offers no history to a line never marked', async () => {
    api.onGet(PLAN_URL).reply(200, PLAN);
    await open();
    await screen.findByLabelText('Marquer faite : Signalisation');
    expect(screen.queryByLabelText('Historique : Signalisation')).toBeNull();
    // Marked once and reopened since: it has one.
    expect(screen.getByLabelText('Historique : Installation de chantier')).toBeTruthy();
  });

  it('is read online only, and never kept on the phone', async () => {
    api.onGet(PLAN_URL).reply(200, DONE('Amel B.'));
    api.onGet(HISTORY_URL).reply(200, EVENTS);
    await open();
    const toggle = await screen.findByLabelText('Historique : Installation de chantier');
    await act(async () => goOffline());
    await fireEvent.press(toggle);
    expect(await screen.findByText('L’historique se lit en ligne.')).toBeTruthy();
    expect(reads()).toBe(0);
    await act(async () => goOnline());
    expect(await screen.findByText(isolated('Bordures à reprendre'))).toBeTruthy();
    const kept = await AsyncStorage.multiGet(await AsyncStorage.getAllKeys());
    expect(JSON.stringify(kept)).not.toMatch(/Bordures|Sami/);
  });

  it('says when it could not be read', async () => {
    api.onGet(PLAN_URL).reply(200, DONE('Amel B.'));
    api.onGet(HISTORY_URL).reply(500);
    await open();
    await fireEvent.press(await screen.findByLabelText('Historique : Installation de chantier'));
    expect(await screen.findByText('Impossible de charger l’historique.')).toBeTruthy();
  });
});

describe('the planning kept, with the box (docs/24 §4)', () => {
  it('keeps where the progress comes from, the latest event and the day — never who marked it', () => {
    const kept = keptLine({ ...NOT_DONE, completionId: 'ev-2', doneAt: '2026-12-07T10:00:00.000Z', doneByLabel: 'Amel B.' });
    expect(kept).toMatchObject({ progressBy: 'done', completionId: 'ev-2', doneAt: '2026-12-07T10:00:00.000Z' });
    expect(kept).not.toHaveProperty('doneByLabel');
    expect(isKeptLine(kept)).toBe(true);
    expect(isKeptLine({ ...kept, doneByLabel: 'Amel B.' })).toBe(false);
    expect(isKeptLine({ ...kept, progressBy: 'manual' })).toBe(false);
    expect(isKeptLine({ ...kept, completionId: 'ev 2' })).toBe(false);
  });
});

describe('a mark refused, said', () => {
  it('has its words in French and in Arabic for every refusal — never its key', () => {
    for (const locale of Object.values(Locale)) {
      for (const reason of DONE_REFUSALS) {
        const key = `done.errors.${reason}`;
        expect({ locale, key, said: translate(locale, key) !== key }).toEqual({ locale, key, said: true });
      }
    }
  });
});

describe('reopening a line marked done (docs/27)', () => {
  const REOPEN_URL = `${BASE}/worksite-tasks/install/reopen`;
  const REOPENER: Access = { permissions: [Permission.PROGRESS_REOPEN], worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] };
  const reopens = () => api.history.post.filter((call) => call.url === REOPEN_URL || `${BASE}${call.url}` === REOPEN_URL).map((call) => JSON.parse(call.data));
  const plans = () => api.history.get.filter((call) => call.url === PLAN_URL || `${BASE}${call.url}` === PLAN_URL).length;
  const BUTTON = 'Rouvrir : Installation de chantier';

  it('asks a reason, sends it trimmed with the latest event read — once, pressed twice — and reads the plan again', async () => {
    api.onGet(PLAN_URL).replyOnce(200, DONE('Amel B.')).onGet(PLAN_URL).reply(200, PLAN);
    api.onPost(REOPEN_URL).reply(204);
    await open(null, [REOPENER]);
    await fireEvent.press(await screen.findByLabelText(BUTTON));
    // Nothing to send without a reason, blank included.
    await fireEvent.changeText(screen.getByLabelText('Motif de la réouverture'), '   ');
    expect(screen.getByLabelText(BUTTON).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.changeText(screen.getByLabelText('Motif de la réouverture'), '  Bordure à refaire  ');
    const send = screen.getByLabelText(BUTTON);
    await act(async () => {
      fireEvent.press(send);
      fireEvent.press(send);
    });
    await waitFor(() => expect(screen.getByText('La tâche est rouverte.')).toBeTruthy());
    expect(reopens()).toEqual([{ reason: 'Bordure à refaire', basedOn: 'ev-2' }]);
    expect(await screen.findByLabelText('Marquer faite : Installation de chantier')).toBeTruthy();
  });

  it('holds the reason to its length on the web', async () => {
    api.onGet(PLAN_URL).reply(200, DONE('Amel B.'));
    await open(null, [REOPENER]);
    await fireEvent.press(await screen.findByLabelText(BUTTON));
    await fireEvent.changeText(screen.getByLabelText('Motif de la réouverture'), 'a'.repeat(PROGRESS_REASON_MAX + 20));
    expect(screen.getByLabelText('Motif de la réouverture').props.value).toHaveLength(PROGRESS_REASON_MAX);
  });

  it('is not offered with progress:reopen on another worksite only, nor without it', async () => {
    api.onGet(PLAN_URL).reply(200, DONE('Amel B.'));
    await open(null, [{ permissions: [Permission.PROGRESS_REOPEN], worksiteIds: ['villa'] }]);
    expect(await screen.findByText(/^Faite le .* par/)).toBeTruthy();
    expect(screen.queryByLabelText(BUTTON)).toBeNull();
    await screen.unmount();

    await open();
    expect(await screen.findByText(/^Faite le .* par/)).toBeTruthy();
    expect(screen.queryByLabelText(BUTTON)).toBeNull();
  });

  it('is online only: offline, it says so and sends nothing', async () => {
    api.onGet(PLAN_URL).reply(200, DONE('Amel B.'));
    await open(null, [REOPENER]);
    await screen.findByLabelText(BUTTON);
    await screen.unmount();

    goOffline();
    api.onGet(PLAN_URL).networkError();
    await open(null, [REOPENER]);
    expect(await screen.findByText('La réouverture se fait en ligne.')).toBeTruthy();
    expect(screen.queryByLabelText(BUTTON)).toBeNull();
    expect(reopens()).toEqual([]);
  });

  it('reads the plan again before asking, when what is shown is a copy kept on the phone', async () => {
    api.onGet(PLAN_URL).replyOnce(200, DONE('Amel B.'));
    await open(null, [REOPENER]);
    await screen.findByLabelText(BUTTON);
    await screen.unmount();

    // The network is back, the plan not yet read again: the copy kept is shown.
    api.onGet(PLAN_URL).networkErrorOnce();
    await open(null, [REOPENER]);
    expect(await screen.findByText(/^Planning lu le/)).toBeTruthy();
    api.onGet(PLAN_URL).reply(200, DONE('Amel B.'));
    const before = plans();
    await fireEvent.press(screen.getByLabelText(BUTTON));
    expect(await screen.findByLabelText('Motif de la réouverture')).toBeTruthy();
    expect(plans()).toBe(before + 1);
  });

  it('says a change made meanwhile, writes nothing, and reads the plan again (409 doneChanged)', async () => {
    api.onGet(PLAN_URL).reply(200, DONE('Amel B.'));
    api.onPost(REOPEN_URL).reply(409, { message: 'x', errors: [{ field: 'basedOn', code: PROGRESS_ERRORS.doneChanged, message: 'x', params: { byLabel: 'Sami K.', kind: 'reopened' } }] });
    await open(null, [REOPENER]);
    await fireEvent.press(await screen.findByLabelText(BUTTON));
    await fireEvent.changeText(screen.getByLabelText('Motif de la réouverture'), 'Bordure à refaire');
    const before = plans();
    await fireEvent.press(screen.getByLabelText(BUTTON));
    expect(await screen.findByText('Elle a déjà été rouverte entre-temps : rien n’a été écrit. Voici son état actuel.')).toBeTruthy();
    await waitFor(() => expect(plans()).toBe(before + 1));
  });

  it('says a finished worksite in its own words — never « no answer »', async () => {
    api.onGet(PLAN_URL).reply(200, DONE('Amel B.'));
    api.onPost(REOPEN_URL).reply(409, { message: 'x', errors: [{ field: 'id', code: PLAN_EDIT_ERRORS.worksiteCompleted, message: 'x' }] });
    await open(null, [REOPENER]);
    await fireEvent.press(await screen.findByLabelText(BUTTON));
    await fireEvent.changeText(screen.getByLabelText('Motif de la réouverture'), 'Bordure à refaire');
    await fireEvent.press(screen.getByLabelText(BUTTON));
    expect(await screen.findByText('Le chantier est terminé : plus rien n’y change.')).toBeTruthy();
    expect(screen.queryByText(/Pas de réponse/)).toBeNull();
  });

  it('keeps « no answer » for no answer and the server’s errors; any other refusal said as one', () => {
    const refusal = (status: number, code?: string, params?: Record<string, unknown>) => new ApiError(status, 'x', code ? [{ field: 'id', code, message: 'x', ...(params ? { params } : {}) }] : undefined);
    expect(reopenError(new Error('network'))).toBe('failed');
    expect(reopenError(refusal(503))).toBe('failed');
    expect(reopenError(refusal(409, PROGRESS_ERRORS.doneChanged, { byLabel: 'Sami K.', kind: 'done' }))).toBe('changed');
    expect(reopenError(refusal(409, PROGRESS_ERRORS.doneChanged, { byLabel: 'Sami K.', kind: 'reopened' }))).toBe('alreadyReopened');
    expect(reopenError(refusal(409, PROGRESS_ERRORS.notDone))).toBe('alreadyReopened');
    expect(reopenError(refusal(409, PLAN_EDIT_ERRORS.worksiteCompleted))).toBe('worksiteCompleted');
    expect(reopenError(refusal(400, PROGRESS_ERRORS.measured))).toBe('refused');
    expect(reopenError(refusal(422))).toBe('refused');
    expect(reopenError(refusal(403))).toBe('notYours');
  });

  it('has its words in French and in Arabic for every refusal — never its key', () => {
    for (const locale of Object.values(Locale)) {
      for (const reason of ['changed', 'alreadyReopened', 'worksiteCompleted', 'reasonRequired', 'reasonTooLong', 'notYours', 'refused', 'failed']) {
        const key = `progress.reopenErrors.${reason}`;
        expect({ locale, key, said: translate(locale, key) !== key }).toEqual({ locale, key, said: true });
      }
    }
  });
});
