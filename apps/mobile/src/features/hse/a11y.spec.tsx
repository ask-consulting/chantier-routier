import AsyncStorage from '@react-native-async-storage/async-storage';
import { HseEventKind, HseSeverity, Permission, type IAttendanceDay, type IHseEvent, type IMyWorksite } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import type { ReactElement } from 'react';
import { siteDay } from '@/features/attendance/model/attendance';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resumeWrites } from '@/shared/offline/outbox';
import { resetMocks } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { HseQueueProvider } from './offline/queue-provider';
import { EventsScreen } from './ui/events-screen';
import { ReportScreen } from './ui/report-screen';
import { TalkFromPlus, TalkScreen } from './ui/talk-screen';

jest.mock('./hse-ready', () => ({ HSE_READY: true }));
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const WS = '00000000-0000-4000-8000-00000000a001';
const WS2 = '00000000-0000-4000-8000-00000000a002';
const W1 = '00000000-0000-4000-8000-000000007731';
const ME = { id: 'u1', firstName: 'أمل', lastName: 'بن صالح', email: 'amel@b.tn', locale: null };
// Names in Arabic too: any Latin letter left in a label is then the app's own.
const site = (id: string, name: string): IMyWorksite => ({ id, code: name, name, client: null, plannedStartDate: null, plannedEndDate: null, health: 'ok', progress: 0, plannedProgress: 0, delayDays: 0, phases: [], nextSteps: [], memberCount: 1 });
const day = (worksiteId: string, name: string): IAttendanceDay => ({ worksiteId, date: siteDay(), validatedAt: null, validatedBy: null, entries: [{ workerId: W1, workerName: name, qualification: 'عامل', present: true, hours: 8, taskId: null, tasks: [], corrections: [] }] });
const event: IHseEvent = {
  id: 'e1', worksiteId: WS, kind: HseEventKind.ACCIDENT, occurredAt: '2026-12-10T08:30:00.000Z', taskId: null, place: null, description: 'طاح في الحفرة', victims: null, severity: HseSeverity.FIRST_AID,
  immediateActions: null, photos: null, photoCount: 0, reportedByLabel: null, reportedAt: '2026-12-10T09:00:00.000Z', cancelled: null, closing: null, corrections: [], actions: [], state: 'open' as IHseEvent['state'], updatedAt: '2026-12-10T09:00:00.000Z',
};
const grant = (worksiteIds: string[]) => ({ accesses: [{ profileId: 'p1', profileName: 'شاف', permissions: [Permission.WORKSITE_READ, Permission.HSE_REPORT, Permission.HSE_READ, Permission.TIMESHEET_READ], allWorksites: false, worksiteIds }] });

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  resumeWrites();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/me/access`).reply(200, grant([WS]));
  api.onGet(`${BASE}/my-worksites`).reply(200, [site(WS, 'طريق سبعة')]);
  api.onGet(`${BASE}/worksites/${WS}/attendance/${siteDay()}`).reply(200, day(WS, 'هادي الجزيري'));
  api.onGet(`${BASE}/worksites/${WS2}/attendance/${siteDay()}`).reply(200, day(WS2, 'نبيل الطرابلسي'));
  // A report's team: its own route (docs/36 §5.8); the talk's stays the roll call.
  api.onGet(`${BASE}/worksites/${WS}/hse-events/team`).reply(200, day(WS, 'هادي الجزيري').entries.map(({ workerId, workerName }) => ({ workerId, name: workerName })));
  api.onGet(`${BASE}/worksites/${WS2}/hse-events/team`).reply(200, day(WS2, 'نبيل الطرابلسي').entries.map(({ workerId, workerName }) => ({ workerId, name: workerName })));
  api.onGet(`${BASE}/worksites/${WS}/hse-events`).reply(200, [event]);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

async function open(node: ReactElement, locale: 'ar' | 'fr' = 'ar') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <HseQueueProvider>
          <I18nProvider accountLocale={locale} known>
            {node}
          </I18nProvider>
        </HseQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

/** Every button and field: named, in Arabic — never a code, never French. */
function namedInArabic({ fieldsExpected = true } = {}) {
  type Node = Exclude<ReturnType<typeof screen.toJSON>, unknown[]>;
  const fields: Node[] = [];
  const walk = (node: Node | string) => {
    if (typeof node !== 'string' && node) {
      if (node.type === 'TextInput') {
        fields.push(node);
      }
      node.children?.forEach(walk);
    }
  };
  const tree = screen.toJSON();
  (Array.isArray(tree) ? tree : [tree]).forEach(walk);
  expect(fields.length > 0).toBe(fieldsExpected);
  const named = [...screen.queryAllByRole('button'), ...fields];
  expect(named.length).toBeGreaterThan(0);
  for (const element of named) {
    const label = String(element?.props.accessibilityLabel ?? '');
    expect({ label, named: label.trim().length > 0, latin: /[A-Za-z]/.test(label) }).toEqual({ label, named: true, latin: false });
  }
}

describe('the safety screens in tounsi: every button and field named (docs/36, accessibility)', () => {
  it('the report', async () => {
    const view = await open(<ReportScreen />);
    expect(await screen.findByText('\u2068هادي الجزيري\u2069')).toBeTruthy();
    namedInArabic();
    await view.unmount();
  });

  it('the talk', async () => {
    const view = await open(<TalkScreen worksiteId={WS} />);
    expect(await screen.findByText('هادي الجزيري')).toBeTruthy();
    namedInArabic();
    await view.unmount();
  });

  it('the reports read — each row says what, when and where it stands', async () => {
    const view = await open(<EventsScreen worksiteId={WS} />);
    expect(await screen.findByLabelText(/^حادث، .*، مازال فما حاجات تتعمل$/)).toBeTruthy();
    namedInArabic({ fieldsExpected: false });
    await view.unmount();
  });
});

describe('while the rights or the worksites are read: « reading », never « none »', () => {
  it('the talk from the « + »', async () => {
    api.onGet(`${BASE}/my-worksites`).reply(() => new Promise(() => undefined));
    const view = await open(<TalkFromPlus />, 'fr');
    expect(await screen.findByText('Lecture de vos droits et de vos chantiers…')).toBeTruthy();
    expect(screen.queryByText(/Aucun chantier/)).toBeNull();
    await view.unmount();
  });

  it('the report, the rights unreadable: said, with a way to try again', async () => {
    api.onGet(`${BASE}/me/access`).reply(500);
    const view = await open(<ReportScreen />, 'fr');
    expect(await screen.findByText('Vos droits ou vos chantiers n’ont pas pu être lus.')).toBeTruthy();
    expect(screen.queryByText(/Aucun chantier/)).toBeNull();
    api.onGet(`${BASE}/me/access`).reply(200, grant([WS]));
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText('\u2068هادي الجزيري\u2069')).toBeTruthy();
    await view.unmount();
  });
});

describe('the talk from the « + », several worksites', () => {
  it('another worksite chosen without going back: its own team', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, grant([WS, WS2]));
    api.onGet(`${BASE}/my-worksites`).reply(200, [site(WS, 'طريق سبعة'), site(WS2, 'فيلا قمرت')]);
    const view = await open(<TalkFromPlus />, 'fr');
    await fireEvent.press(await screen.findByText('طريق سبعة'));
    expect(await screen.findByText('هادي الجزيري')).toBeTruthy();
    await fireEvent.press(screen.getByText('فيلا قمرت'));
    expect(await screen.findByText('نبيل الطرابلسي')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('هادي الجزيري')).toBeNull());
    await view.unmount();
  });
});
