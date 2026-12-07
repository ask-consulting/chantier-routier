import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import {
  CONSUMPTION_ERRORS,
  MaterialUnit,
  Permission,
  PlanNodeLevel,
  type IMaterialCategory,
  type IOwnMaterial,
  type ITaskMaterial,
  type IWorksitePlan,
} from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { siteDay } from '@/features/attendance/model/attendance';
import { formatDay } from '@/features/journal/model/day';
import { daysOffered } from './model/consumption';
import { SessionProvider } from '@/features/session/session-provider';
import { ControlQueueProvider } from '@/features/worksites/offline/control-queue-provider';
import { ProgressScreen } from '@/features/worksites/ui/progress-screen';
import { QuantityQueueProvider } from '@/features/quantities/offline/queue-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks, router } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import type { QueuedConsumption } from './offline/queue';
import { ConsumptionQueueProvider } from './offline/queue-provider';
import { keepQueue, readChoices } from './offline/storage';
import { ConsumptionScreen } from './ui/consumption-screen';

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
let mockReady = false;
jest.mock('./ready', () => ({
  get CONSUMPTION_READY() {
    return mockReady;
  },
}));

const BASE = 'https://api.test';
const NEEDS_URL = `${BASE}/worksites/rn7/task-materials`;
const RECORD_URL = `${BASE}/worksites/rn7/material-consumptions`;
const FOREMAN = [Permission.WORKSITE_READ, Permission.PROGRESS_RECORD, Permission.MATERIAL_READ, Permission.CONSUMPTION_RECORD];
const LTR = (text: string) => `${String.fromCharCode(0x2066)}${text}${String.fromCharCode(0x2069)}`;

// What the API answers, as the contract (#371) says — a price included, as for a `budget:read` caller.
const need = (more: Partial<ITaskMaterial> = {}): ITaskMaterial => ({
  id: 'n1',
  taskId: 'base',
  materialId: 'grave',
  labels: { fr: 'Grave', ar: 'قرافة' },
  label: null,
  unit: MaterialUnit.TONNE,
  quantity: 35,
  unitPrice: 42_000,
  plannedCost: 1_470_000,
  ...more,
});
const CATALOG: IMaterialCategory[] = [
  {
    id: 'c1',
    code: 'granulats',
    labels: { fr: 'Granulats' },
    materials: [
      { id: 'grave', code: 'grave', categoryId: 'c1', unit: MaterialUnit.TONNE, labels: { fr: 'Grave', ar: 'قرافة' } },
      { id: 'sable', code: 'sable', categoryId: 'c1', unit: MaterialUnit.CUBIC_METRE, labels: { fr: 'Sable', ar: 'رمل' } },
    ],
  },
];
const OWN: IOwnMaterial[] = [{ id: 'own-1', categoryId: 'c1', label: 'Tuf de Mornag', unit: MaterialUnit.CUBIC_METRE }];

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  mockReady = false;
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null });
  api.onGet(NEEDS_URL).reply(200, [need(), need({ id: 'n2', taskId: 'other', materialId: 'sable' })]);
  api.onGet(`${BASE}/material-catalog`).reply(200, CATALOG);
  api.onGet(`${BASE}/materials`).reply(200, OWN);
});
afterEach(() => {
  api.restore();
  renewals.restore();
  jest.restoreAllMocks();
});

async function open(ui: React.ReactElement = <ConsumptionScreen worksiteId="rn7" taskId="base" taskLabel="Couche de base" />, permissions = FOREMAN, locale: string | null = null) {
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: ['rn7'] }] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          <QuantityQueueProvider>
            <ControlQueueProvider>
              <ConsumptionQueueProvider>{ui}</ConsumptionQueueProvider>
            </ControlQueueProvider>
          </QuantityQueueProvider>
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const posts = () => api.history.post.filter((call) => call.url?.includes('/material-consumptions')).map((call) => JSON.parse(call.data as string) as Record<string, unknown>);

async function enter(quantity: string) {
  await fireEvent.press(await screen.findByText('Grave'));
  await fireEvent.changeText(screen.getByLabelText('Quantité consommée de Grave, en t'), quantity);
  await fireEvent.press(screen.getByText('Enregistrer'));
}


describe('the entry', () => {
  it('shows the task’s planned material first with its quantity, and keeps no price on the phone', async () => {
    await open();
    await fireEvent.press(await screen.findByText('Grave'));
    expect(screen.getByText(`Prévu sur la tâche : ${LTR('35 t')}`)).toBeTruthy();
    expect((await readChoices('u1', 'rn7', 'base'))?.value.map((choice) => choice.materialId)).toEqual(['grave', 'sable', 'own-1']);
    expect(JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()))).not.toMatch(/unitPrice|plannedCost|42000|1470000/);
    await screen.unmount();
  });

  it('records under a key of its own: the contract’s body, and 201 is done', async () => {
    api.onPost(RECORD_URL).reply(201, {});
    await open();
    await enter('12,5');
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual({ clientId: expect.stringMatching(/^00000000-0000-4000-8000-\d{12}$/), taskId: 'base', materialId: 'grave', quantity: 12.5, usedOn: siteDay() });
    await waitFor(() => expect(screen.queryByText(/pas encore envoyée/)).toBeNull());
    await screen.unmount();
  });

  it('asks nothing of a quantity the API would refuse, nor without a material', async () => {
    await open();
    await screen.findByText('Grave');
    await fireEvent.press(screen.getByText('Enregistrer'));
    expect(screen.getByText('Choisissez la matière.')).toBeTruthy();
    await enter('1,2345');
    expect(screen.getByText(/trois décimales au plus/)).toBeTruthy();
    expect(posts()).toHaveLength(0);
    await screen.unmount();
  });

  it('warns on the oldest day only: kept offline past midnight, it may be refused', async () => {
    await open();
    await screen.findByText('Grave');
    expect(screen.queryByText(/jour le plus ancien permis/)).toBeNull();
    await fireEvent.press(screen.getByText(formatDay(daysOffered(siteDay()).at(-1)!, 'fr')));
    expect(screen.getByText(/jour le plus ancien permis/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Hier'));
    expect(screen.queryByText(/jour le plus ancien permis/)).toBeNull();
    await screen.unmount();
  });
});

describe('without network', () => {
  it('enters from the materials kept, and sends once back online', async () => {
    const first = await open();
    await screen.findByText('Grave');
    await first.unmount();
    api.onGet(NEEDS_URL).networkError();
    goOffline();
    await open();
    expect(await screen.findByText(/Hors réseau : matières lues le/)).toBeTruthy();
    api.onPost(RECORD_URL).reply(201, {});
    await enter('3');
    expect(await screen.findByText('Gardé sur le téléphone : envoyé dès que possible.')).toBeTruthy();
    expect(posts()).toHaveLength(0);
    await act(async () => goOnline());
    await waitFor(() => expect(posts()).toHaveLength(1));
    await screen.unmount();
  });
});

describe('a refusal', () => {
  it('is said in the person’s language on the row, sent once and never again', async () => {
    api.onPost(RECORD_URL).reply(400, { statusCode: 400, message: 'x', errors: [{ field: 'materialId', code: CONSUMPTION_ERRORS.materialUnknown, message: 'x' }] });
    await open(undefined, FOREMAN, 'ar');
    await fireEvent.press(await screen.findByText('قرافة'));
    await fireEvent.changeText(screen.getByLabelText('الكمية المستهلكة من قرافة، بـطن'), '2');
    await fireEvent.press(screen.getByText('تسجيل'));
    expect(await screen.findByText('هذه المادة لم تعد موجودة، أو تمت أرشفتها.')).toBeTruthy();
    expect(posts()).toHaveLength(1);
    await screen.unmount();
  });

  it('kept on the phone, is shown on its task and can be taken off', async () => {
    const queued: QueuedConsumption = {
      key: '00000000-0000-4000-8000-000000000099',
      worksiteId: 'rn7',
      taskId: 'base',
      taskLabel: 'Couche de base',
      materialId: 'grave',
      materialName: 'Grave',
      unit: MaterialUnit.TONNE,
      quantity: 3,
      usedOn: siteDay(),
      queuedAt: Date.now(),
      attempts: 1,
      nextTryAt: Date.now(),
      refused: 'usedOnOutOfRange',
    };
    await keepQueue('u1', [queued]);
    await open();
    expect(await screen.findByText('Ce jour est hors de la période permise : aujourd’hui ou les 7 jours passés.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Retirer du téléphone'));
    await waitFor(() => expect(screen.queryByText(/hors de la période permise/)).toBeNull());
    await screen.unmount();
  });

  it('opens to no one without consumption:record', async () => {
    await open(undefined, [Permission.WORKSITE_READ, Permission.PROGRESS_RECORD]);
    expect(await screen.findByText('Vous ne pouvez pas saisir les matériaux de ce chantier.')).toBeTruthy();
    expect(screen.queryByText('Enregistrer')).toBeNull();
    await screen.unmount();
  });
});

describe('from the progress screen', () => {
  const PLAN: IWorksitePlan = {
    tasks: [{ id: 'base', level: PlanNodeLevel.TASK, label: 'Couche de base', isControl: false, plannedStart: null, plannedEnd: null, progress: 10, children: [] }],
  };

  it('offers « Matériaux » once the API is there, under consumption:record', async () => {
    mockReady = true;
    api.onGet(`${BASE}/worksites/rn7/plan`).reply(200, PLAN);
    await open(<ProgressScreen worksiteId="rn7" />);
    await fireEvent.press(await screen.findByLabelText('Matériaux consommés : Couche de base'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/consumption', params: { worksite: 'rn7', task: 'base', label: 'Couche de base' } });
    await screen.unmount();
  });

  it('offers nothing without the right, nor before the API is there', async () => {
    mockReady = true;
    api.onGet(`${BASE}/worksites/rn7/plan`).reply(200, PLAN);
    const without = await open(<ProgressScreen worksiteId="rn7" />, [Permission.WORKSITE_READ, Permission.PROGRESS_RECORD]);
    expect(await screen.findByText('Couche de base')).toBeTruthy();
    expect(screen.queryByText('Matériaux')).toBeNull();
    await without.unmount();
    mockReady = false;
    await open(<ProgressScreen worksiteId="rn7" />);
    expect(await screen.findByText('Couche de base')).toBeTruthy();
    expect(screen.queryByText('Matériaux')).toBeNull();
    await screen.unmount();
  });
});
