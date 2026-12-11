import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import MockAdapter from 'axios-mock-adapter';
import { ApiError, CONSUMPTION_ERRORS, MaterialUnit, type IMaterialCategory, type IOwnMaterial, type ITaskMaterial } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, NetworkError, sessionClient } from '@/shared/api/http-client';
import { pendingRows } from '@/shared/offline/pending-rows';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { fetchChoices } from './api';
import { choicesOf, daysOffered, quantityOf } from './model/consumption';
import { isQueuedConsumption, outcomeOf, type QueuedConsumption } from './offline/queue';
import { ConsumptionQueueProvider, useConsumptionQueue, type NewConsumption } from './offline/queue-provider';
import { isKeptChoice, keepChoices, keepQueue, readChoices, readQueue } from './offline/storage';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const RECORD_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/material-consumptions`;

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
const PRICE = /(?<!\d)(?:42000|1470000)(?!\d)|unitPrice|plannedCost/;

const fresh = (key: string): NewConsumption => ({
  key,
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
  taskId: 'base',
  taskLabel: 'Couche de base',
  materialId: 'grave',
  materialName: 'Grave',
  unit: MaterialUnit.TONNE,
  quantity: 12.5,
  usedOn: '2026-12-07',
});
const KEY = '00000000-0000-4000-8000-000000000001';

let api: MockAdapter;
let renewals: MockAdapter;
let queue: ReturnType<typeof useConsumptionQueue>;
function Probe() {
  const current = useConsumptionQueue();
  useEffect(() => {
    queue = current;
  });
  return null;
}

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
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [] });
});
afterEach(() => {
  api.restore();
  renewals.restore();
  jest.restoreAllMocks();
});

async function open() {
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionProvider>
        <ConsumptionQueueProvider>
          <Probe />
        </ConsumptionQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(queue).toBeDefined());
  return view;
}
const posts = () => api.history.post.filter((call) => call.url?.includes('/material-consumptions')).map((call) => JSON.parse(call.data as string) as Record<string, unknown>);
const left = async () => (await readQueue('u1')).queue;

describe('what the entry will offer', () => {
  it('puts the task’s planned materials first, each material once, and keeps no price', () => {
    const choices = choicesOf('base', [need(), need({ id: 'n2', taskId: 'other', materialId: 'sable' })], CATALOG, OWN);
    expect(choices.map((choice) => choice.materialId)).toEqual(['grave', 'sable', 'own-1']);
    expect(choices[0]).toEqual({ materialId: 'grave', labels: { fr: 'Grave', ar: 'قرافة' }, label: null, unit: 't', planned: 35 });
    expect(choices[1]!.planned).toBeNull();
    expect(JSON.stringify(choices)).not.toMatch(PRICE);
  });

  it('reads the task’s needs, the catalog and the organization’s own — and only the needs without material:read', async () => {
    api.onGet(`${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/task-materials`).reply(200, [need()]);
    api.onGet(`${BASE}/material-catalog`).replyOnce(200, CATALOG).onGet(`${BASE}/material-catalog`).reply(403, {});
    api.onGet(`${BASE}/materials`).replyOnce(200, OWN).onGet(`${BASE}/materials`).reply(403, {});
    expect((await fetchChoices('00000000-0000-4000-8000-0000000007a7', 'base')).map((choice) => choice.materialId)).toEqual(['grave', 'sable', 'own-1']);
    expect((await fetchChoices('00000000-0000-4000-8000-0000000007a7', 'base')).map((choice) => choice.materialId)).toEqual(['grave']);
  });

  it('takes a quantity the site’s way, within the contract’s bounds', () => {
    expect(quantityOf('12,5')).toBe(12.5);
    expect(quantityOf('1000000')).toBe(1_000_000);
    for (const wrong of ['0', '-1', '1,2345', '1000000,001', 'douze', '']) {
      expect(quantityOf(wrong)).toBeNull();
    }
  });

  it('offers today and the seven days before it, no more', () => {
    expect(daysOffered('2026-12-07')).toEqual(['2026-12-07', '2026-12-06', '2026-12-05', '2026-12-04', '2026-12-03', '2026-12-02', '2026-12-01', '2026-11-30']);
  });
});

describe('the materials kept on the phone', () => {
  it('keeps names, units and planned quantities — never a price, even read with one', async () => {
    await keepChoices('u1', '00000000-0000-4000-8000-0000000007a7', 'base', choicesOf('base', [need()], CATALOG, OWN));
    expect((await readChoices('u1', '00000000-0000-4000-8000-0000000007a7', 'base'))?.value.map((choice) => choice.materialId)).toEqual(['grave', 'sable', 'own-1']);
    expect(JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()))).not.toMatch(PRICE);
  });

  it('refuses a kept list a price slipped into — the whole of it', async () => {
    const choice = { materialId: 'grave', labels: { fr: 'Grave' }, label: null, unit: 't', planned: 35 };
    expect(isKeptChoice(choice)).toBe(true);
    expect(isKeptChoice({ ...choice, unitPrice: 42_000 })).toBe(false);
    expect(isKeptChoice({ ...choice, unit: 'tonnes' })).toBe(false);
    await keepChoices('u1', '00000000-0000-4000-8000-0000000007a7', 'base', [choice, { ...choice, materialId: 'sable', unitPrice: 42_000 }] as never);
    expect(await readChoices('u1', '00000000-0000-4000-8000-0000000007a7', 'base')).toBeNull();
  });
});

describe('the queue', () => {
  it('sends the contract’s body under its key — 201 is done', async () => {
    api.onPost(RECORD_URL).reply(201, {});
    const view = await open();
    await act(() => queue.record(fresh(KEY)));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual({ clientId: KEY, taskId: 'base', materialId: 'grave', quantity: 12.5, usedOn: '2026-12-07' });
    await waitFor(async () => expect(await left()).toEqual([]));
    await view.unmount();
  });

  it('sends again after no answer under the same key — and 200, the API’s « already had it », is done too', async () => {
    api.onPost(RECORD_URL).replyOnce(() => Promise.reject(new NetworkError(true))).onPost(RECORD_URL).reply(200, {});
    const view = await open();
    await act(() => queue.record(fresh(KEY)));
    await waitFor(async () => expect((await left())[0]?.attempts).toBe(1));
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 6_000);
    await act(async () => goOffline());
    await act(async () => goOnline());
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts().map((body) => body.clientId)).toEqual([KEY, KEY]);
    await waitFor(async () => expect(await left()).toEqual([]));
    await view.unmount();
  });

  it('keeps a refusal as a key, sends it never again, and shows it in « Envois en attente »', async () => {
    api.onPost(RECORD_URL).reply(400, { statusCode: 400, message: 'Material archived', errors: [{ field: 'materialId', code: CONSUMPTION_ERRORS.materialUnknown, message: 'Material archived' }] });
    const view = await open();
    await act(() => queue.record(fresh(KEY)));
    await waitFor(async () => expect((await left())[0]?.refused).toBe('materialUnknown'));
    expect(JSON.stringify(await left())).not.toMatch(/archived/);
    expect(pendingRows().find((row) => row.source === 'consumptions')).toMatchObject({
      what: 'pending.what.consumption',
      detail: { key: 'pending.detail.consumption', values: { material: 'Grave', quantity: '12,5', unit: 't', task: 'Couche de base', day: '2026-12-07' } },
      state: { kind: 'refused', reason: 'consumptions.errors.materialUnknown' },
    });
    await act(async () => goOffline());
    await act(async () => goOnline());
    expect(posts()).toHaveLength(1);
    await view.unmount();
  });

  it('says each refusal by its code, else by its status — never the API’s words', () => {
    const refused = (status: number, code?: string) => new ApiError(status, 'x', code ? [{ field: 'f', code, message: 'x' }] : undefined);
    for (const name of Object.keys(CONSUMPTION_ERRORS) as (keyof typeof CONSUMPTION_ERRORS)[]) {
      expect(outcomeOf(refused(409, CONSUMPTION_ERRORS[name]))).toEqual({ kind: 'refused', reason: name });
    }
    expect(outcomeOf(refused(404))).toEqual({ kind: 'refused', reason: 'notYours' });
    expect(outcomeOf(refused(403))).toEqual({ kind: 'refused', reason: 'notYours' });
    expect(outcomeOf(refused(400))).toEqual({ kind: 'refused', reason: 'invalid' });
    expect(outcomeOf(refused(401))).toEqual({ kind: 'session' });
    expect(outcomeOf(refused(503))).toEqual({ kind: 'retry' });
    expect(outcomeOf(new NetworkError(false))).toEqual({ kind: 'retry' });
  });

  it('takes « already cancelled » as done for a cancel only — a replace finding its line gone is refused', () => {
    const already = new ApiError(409, 'x', [{ field: 'id', code: CONSUMPTION_ERRORS.alreadyCancelled, message: 'x' }]);
    expect(outcomeOf(already, { cancels: 'l1' })).toEqual({ kind: 'done' });
    expect(outcomeOf(already, {})).toEqual({ kind: 'refused', reason: 'alreadyCancelled' });
    expect(outcomeOf(new ApiError(400, 'x', [{ field: 'id', code: CONSUMPTION_ERRORS.usedOnOutOfRange, message: 'x' }]), { cancels: 'l1' })).toEqual({ kind: 'refused', reason: 'usedOnOutOfRange' });
  });

  it('reads back only what this app writes: a refusal as a known key, no field more', async () => {
    const kept: QueuedConsumption = { ...fresh(KEY), queuedAt: Date.now(), attempts: 0, nextTryAt: Date.now() };
    expect(isQueuedConsumption(kept)).toBe(true);
    expect(isQueuedConsumption({ ...kept, refused: 'materialUnknown' })).toBe(true);
    expect(isQueuedConsumption({ ...kept, refused: 'Cette matière n’existe plus.' })).toBe(false);
    expect(isQueuedConsumption({ ...kept, unitPrice: 42_000 })).toBe(false);
    expect(isQueuedConsumption({ ...kept, quantity: 0 })).toBe(false);
    expect(isQueuedConsumption({ ...kept, cancels: 'l1' })).toBe(true);
    expect(isQueuedConsumption({ ...kept, replaces: 'l1' })).toBe(true);
    expect(isQueuedConsumption({ ...kept, cancels: 'l1', replaces: 'l2' })).toBe(false);
    expect(isQueuedConsumption({ ...kept, cancels: '../l1' })).toBe(false);
    await keepQueue('u1', [kept, { ...kept, key: '00000000-0000-4000-8000-000000000002', unitPrice: 1 } as never]);
    expect((await left()).map((entry) => entry.key)).toEqual([KEY]);
  });
});
