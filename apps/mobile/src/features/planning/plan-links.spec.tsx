import AsyncStorage from '@react-native-async-storage/async-storage';
import { expectedSchedule, PlanNodeLevel, siteToday, TaskLinkKind, type IMyWorksite, type IWorksiteTask } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { keep, read } from '@/shared/offline/device-store';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { leavesOf, scheduleNotes, type PlanLine } from './model/planning';
import { readPlan } from './storage';
import { PlanningScreen } from './ui/planning-screen';

// Open here, as it will be once the API sends the links (docs/33 §7).
jest.mock('./links-ready', () => ({ PLAN_LINKS_READY: true }));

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

const task = (id: string, label: string, more: Partial<IWorksiteTask> = {}): IWorksiteTask => ({
  id,
  level: PlanNodeLevel.SUBTASK,
  label,
  isControl: false,
  plannedStart: null,
  plannedEnd: null,
  progress: 0,
  children: [],
  ...more,
});
// « Compactage » started late and is half done; « Couche de base » waits for it, and so slips.
const TREE: IWorksiteTask[] = [
  task('phase', 'Chaussée', {
    level: PlanNodeLevel.PHASE,
    children: [
      task('compactage', 'Compactage', { plannedStart: day(-10), plannedEnd: day(-2), progress: 50, actualStart: day(-6), actualEnd: null }),
      task('couche', 'Couche de base', { plannedStart: day(-1), plannedEnd: day(4), progress: 0, actualStart: null, actualEnd: null }),
      task('bordures', 'Bordures', { plannedStart: day(1), plannedEnd: day(30), progress: 0, actualStart: null, actualEnd: null }),
    ],
  }),
];
const LINKS = [{ id: 'l1', predecessorId: 'compactage', successorId: 'couche', kind: TaskLinkKind.FINISH_START, lagDays: 0 }];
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
  api.restore();
  renewals.restore();
});

async function open(locale: string | null = null) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          <PlanningScreen worksiteId="00000000-0000-4000-8000-0000000007a7" />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}


describe('the planning’s links, read on the phone (docs/33 §3.6)', () => {
  it('takes shared’s schedule as it is: the slip, what a line comes after, the critical mark', () => {
    const lines = TREE as unknown as PlanLine[];
    const notes = scheduleNotes(lines, LINKS, TODAY);
    const shared = expectedSchedule(
      leavesOf(lines).map(({ line }) => line),
      LINKS,
      TODAY,
    );
    const couche = notes.get('couche')!;
    expect(couche.slipDays).toBe(shared.lines.get('couche')!.slipDays);
    expect(couche.slipDays).toBeGreaterThan(0);
    expect(couche.after).toEqual(['Compactage']);
    expect(couche.critical).toBe(shared.lines.get('couche')!.critical);
    // No link into « Compactage »: it comes after nothing.
    expect(notes.get('compactage')!.after).toEqual([]);
    // A parent never has a note: only lowest lines are scheduled.
    expect(notes.has('phase')).toBe(false);
  });

  it('puts the pushing line first, then the others; a link to a line that is not a lowest one is skipped', () => {
    const lines = TREE as unknown as PlanLine[];
    const links = [
      { predecessorId: 'bordures', successorId: 'couche', lagDays: -60 },
      { predecessorId: 'compactage', successorId: 'couche', lagDays: 0 },
      { predecessorId: 'phase', successorId: 'couche', lagDays: 0 },
    ];
    expect(scheduleNotes(lines, links, TODAY).get('couche')!.after).toStrictEqual(['Compactage', 'Bordures']);
  });

  it('says « +N j · après « Compactage » » on the line, in full to a reader — in French and in Tunisian', async () => {
    api.onGet(PLAN).reply(200, { tasks: TREE, links: LINKS });
    const lines = TREE as unknown as PlanLine[];
    const slip = scheduleNotes(lines, LINKS, TODAY).get('couche')!.slipDays;
    const shown = await open();
    await fireEvent.press(await screen.findByRole('button', { name: /^Chaussée, / }));
    const note = screen.getAllByText(new RegExp(`^\u2066\\+${slip} j\u2069 · après \u2068Compactage\u2069`));
    expect(note.length).toBeGreaterThan(0);
    // Said in full, in the tree and in « Les 7 prochains jours » alike.
    expect(screen.getByLabelText(new RegExp(`^Couche de base, du .*attendue ${slip} jours? après la date prévue, après Compactage`))).toBeTruthy();
    expect(screen.getByLabelText(new RegExp(`^Couche de base, dans Chaussée, .*attendue ${slip} jours? après la date prévue, après Compactage`))).toBeTruthy();
    // The line it comes after is not made late by it.
    expect(screen.queryAllByText(/après .*Bordures/)).toEqual([]);
    await shown.unmount();

    const inArabic = await open('ar');
    await fireEvent.press(await screen.findByRole('button', { name: /^Chaussée، |^Chaussée, / }));
    expect(screen.getAllByText(/بعد \u2068Compactage\u2069/).length).toBeGreaterThan(0);
    await inArabic.unmount();
  });

  it('keeps the links and the actual dates — ids and days only — and reads them back without network', async () => {
    api.onGet(PLAN).reply(200, { tasks: TREE, links: LINKS });
    const first = await open();
    await screen.findByRole('button', { name: /^Chaussée, / });
    await waitFor(async () => expect((await readPlan('u1', '00000000-0000-4000-8000-0000000007a7'))?.value.links).toEqual([{ predecessorId: 'compactage', successorId: 'couche', lagDays: 0 }]));
    const kept = (await readPlan('u1', '00000000-0000-4000-8000-0000000007a7'))!.value;
    expect(kept.lines[0]!.children[0]).toMatchObject({ actualStart: day(-6), actualEnd: null });
    await first.unmount();

    goOffline();
    api.onGet(PLAN).networkError();
    const offline = await open();
    await fireEvent.press(await screen.findByRole('button', { name: /^Chaussée, / }));
    expect(screen.getAllByText(/après \u2068Compactage\u2069/).length).toBeGreaterThan(0);
    await offline.unmount();
  });

  it('joins two lines it comes after with the reader’s comma: « , » in French, « ، » in Arabic', async () => {
    const links = [...LINKS, { id: 'l2', predecessorId: 'bordures', successorId: 'couche', kind: TaskLinkKind.FINISH_START, lagDays: -60 }];
    api.onGet(PLAN).reply(200, { tasks: TREE, links });
    const fr = await open();
    await fireEvent.press(await screen.findByRole('button', { name: /^Chaussée, / }));
    expect(screen.getAllByText(/après \u2068Compactage\u2069, \u2068Bordures\u2069/).length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/،/)).toEqual([]);
    await fr.unmount();

    const ar = await open('ar');
    await fireEvent.press(await screen.findByRole('button', { name: /^Chaussée/ }));
    expect(screen.getAllByText(/بعد \u2068Compactage\u2069، \u2068Bordures\u2069/).length).toBeGreaterThan(0);
    await ar.unmount();
  });

  it('erases what was kept, links and actual dates included, once the worksite is out of reach (404, 403)', async () => {
    for (const status of [404, 403]) {
      api.onGet(PLAN).replyOnce(200, { tasks: TREE, links: LINKS });
      const kept = await open();
      await screen.findByRole('button', { name: /^Chaussée, / });
      await waitFor(async () => expect((await readPlan('u1', '00000000-0000-4000-8000-0000000007a7'))?.value.links).toHaveLength(1));
      expect(JSON.stringify((await read('u1', 'planning.00000000-0000-4000-8000-0000000007a7'))?.value)).toMatch(/actualStart/);
      await kept.unmount();

      api.onGet(PLAN).replyOnce(status, { message: 'x' });
      const gone = await open();
      expect(await screen.findByText('Le planning n’a pas pu être lu.')).toBeTruthy();
      // The raw store, under the very key it was kept by: nothing left.
      await waitFor(async () => expect(await read('u1', 'planning.00000000-0000-4000-8000-0000000007a7')).toBeNull());
      await gone.unmount();
    }
  });

  it('reads the bare lines an older version kept, with no link; a link off the format is not shown', async () => {
    const lines = [{ id: 'a', level: 'subtask', label: 'A', isControl: false, plannedStart: null, plannedEnd: null, progress: 0, children: [] }];
    await keep('u1', 'planning.00000000-0000-4000-8000-0000000007a7', lines);
    expect((await readPlan('u1', '00000000-0000-4000-8000-0000000007a7'))?.value).toEqual({ lines, links: [] });
    await keep('u1', 'planning.00000000-0000-4000-8000-0000000007a7', { lines, links: [{ predecessorId: 'a', successorId: 'b', lagDays: 0, label: 'Karim' }] });
    expect(await readPlan('u1', '00000000-0000-4000-8000-0000000007a7')).toBeNull();
    await keep('u1', 'planning.00000000-0000-4000-8000-0000000007a7', { lines, links: [{ predecessorId: 'a', successorId: 'b', lagDays: 400 }] });
    expect(await readPlan('u1', '00000000-0000-4000-8000-0000000007a7')).toBeNull();
  });
});
