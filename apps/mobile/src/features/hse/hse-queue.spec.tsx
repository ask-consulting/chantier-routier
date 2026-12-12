import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError, HSE_ERRORS, HseEventKind, HseSeverity } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import type { ReactNode } from 'react';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, NetworkError, sessionClient } from '@/shared/api/http-client';
import { reopen } from '@/shared/offline/device-store';
import { pendingWrites, resumeWrites, setPendingWrites } from '@/shared/offline/outbox';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { bodyOf, isQueuedReport, LOCAL_ERROR_TRIES, outcomeOf, splitByAge, type QueuedReport } from './offline/queue';
import { HseQueueProvider, useHseQueue, type NewReport } from './offline/queue-provider';
import { keepQueue, readQueue } from './offline/storage';
import { files } from '@/test/file-system';
import { hasPhoto, keepPhoto } from '@/shared/offline/photo-store';

let mockReady = true;
jest.mock('./hse-ready', () => ({
  get HSE_READY() {
    return mockReady;
  },
}));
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
const WS = '00000000-0000-4000-8000-00000000a001';
const W1 = '00000000-0000-4000-8000-000000007731';
const W2 = '00000000-0000-4000-8000-000000007732';
const K = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn' };
const URL = `${BASE}/worksites/${WS}/hse-events`;
const NOW = Date.UTC(2026, 11, 11, 9);

const nearMiss: NewReport = { worksiteId: WS, kind: HseEventKind.NEAR_MISS, occurredAt: '2026-12-11T08:30:00.000Z', description: 'Une planche tombée de l’échafaudage, personne dessous.' };
const accident: NewReport = {
  ...nearMiss,
  kind: HseEventKind.ACCIDENT,
  description: 'Coupure à la main en déchargeant des bordures.',
  victims: [W1],
  severity: HseSeverity.FIRST_AID,
  place: 'PK 2+300',
  immediateActions: 'Pansement, gants changés.',
};
const queued = (more: Partial<QueuedReport> = {}): QueuedReport => ({ ...accident, key: K(1), queuedAt: NOW, attempts: 0, nextTryAt: NOW, ...more });

let api: MockAdapter;
let renewals: MockAdapter;
let bodies: Record<string, unknown>[];
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  setPendingWrites('hse', 0);
  resumeWrites();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  bodies = [];
  mockReady = true;
  reopen(ME.id);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

const answer =
  (status: number, errors?: { field: string; code: string }[]) =>
  (config: { data?: string }): [number, unknown] => {
    bodies.push(JSON.parse(config.data!) as Record<string, unknown>);
    return [status, status < 300 ? { id: 'e1' } : { statusCode: status, message: 'x', ...(errors ? { errors: errors.map((one) => ({ ...one, message: 'x' })) } : {}) }];
  };

async function mount<T = ReturnType<typeof useHseQueue>>(use: () => T = useHseQueue as () => T) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <HseQueueProvider>{children}</HseQueueProvider>
      </SessionProvider>
    </QueryClientProvider>
  );
  const hook = await renderHook(use, { wrapper });
  await waitFor(() => expect(api.history.get.some((request) => request.url?.endsWith('/auth/me'))).toBe(true));
  return hook;
}
const settledWrites = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await waitFor(() => expect(pendingWrites()).toBe(0));
};

describe('a safety report, sent from the phone (docs/36 §4)', () => {
  it('a near miss: three fields, under its requestId — and nothing of the answer kept', async () => {
    api.onPost(URL).reply(answer(201));
    const view = await mount();
    await act(() => view.result.current.report(nearMiss));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), kind: 'near_miss', occurredAt: nearMiss.occurredAt, description: nearMiss.description });
    await waitFor(async () => expect((await readQueue(ME.id)).queue).toEqual([]));
    expect(JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()))).not.toMatch(/planche|"e1"/);
    await view.unmount();
  });

  it('a cut, then a 5xx: sent again under the same requestId — the API keeps one report', async () => {
    api.onPost(URL).networkErrorOnce().onPost(URL).replyOnce(answer(503)).onPost(URL).reply(answer(201));
    const view = await mount();
    await act(() => view.result.current.report(accident));
    await waitFor(() => expect(api.history.post.length).toBeGreaterThanOrEqual(1));
    // Past the longest wait, from the real clock: the retry's wait was set on it.
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now');
    for (const later of [start + 10 * 60_000, start + 20 * 60_000]) {
      clock.mockReturnValue(later);
      await act(async () => goOffline());
      await act(async () => goOnline());
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await waitFor(() => expect(bodies).toHaveLength(2));
    const keys = api.history.post.map((request) => (JSON.parse(request.data as string) as { requestId: string }).requestId);
    expect(new Set(keys).size).toBe(1);
    expect(bodies[1]).toMatchObject({ victims: [W1], severity: 'first_aid', place: 'PK 2+300' });
    clock.mockRestore();
    await view.unmount();
  });

  it('its key refused as another’s: kept refused, never sent again on its own — a new key only when the person starts again', async () => {
    api.onPost(URL).replyOnce(answer(409, [{ field: 'requestId', code: HSE_ERRORS.requestIdTaken }])).onPost(URL).reply(answer(201));
    const view = await mount();
    await act(() => view.result.current.report(nearMiss));
    await waitFor(() => expect(view.result.current.reports[0]?.refused).toBe('hse.refused.requestIdTaken'));
    const first = view.result.current.reports[0]!.key;
    await act(async () => goOffline());
    await act(async () => goOnline());
    await settledWrites();
    expect(bodies).toHaveLength(1);
    await act(() => view.result.current.restart(first));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]!.requestId).not.toBe(first);
    expect(bodies[1]).toEqual({ ...bodies[0], requestId: bodies[1]!.requestId });
    await view.unmount();
  });

  it('unanswered, then refused: « Recommencer » keeps the key — the API may hold it; only a key taken gets a new one', async () => {
    api.onPost(URL).networkErrorOnce().onPost(URL).replyOnce(answer(403)).onPost(URL).replyOnce(answer(409, [{ field: 'requestId', code: HSE_ERRORS.requestIdTaken }])).onPost(URL).reply(answer(201));
    const view = await mount();
    await act(() => view.result.current.report(nearMiss));
    await waitFor(() => expect(view.result.current.reports[0]?.answerLost).toBe(true));
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start + 10 * 60_000);
    await act(async () => goOffline());
    await act(async () => goOnline());
    await waitFor(() => expect(view.result.current.reports[0]?.refused).toBe('hse.refused.forbidden'));
    const key = view.result.current.reports[0]!.key;
    await act(() => view.result.current.restart(key));
    await waitFor(() => expect(view.result.current.reports[0]?.refused).toBe('hse.refused.requestIdTaken'));
    expect(bodies.map((body) => body.requestId)).toEqual([key, key]);
    // The key another's: a new one, though an answer was lost before.
    await act(() => view.result.current.restart(key));
    await waitFor(() => expect(bodies).toHaveLength(3));
    expect(bodies[2]!.requestId).not.toBe(key);
    clock.mockRestore();
    await view.unmount();
  });

  it('kept on the phone by worker id only — no victim’s name beside a severity', async () => {
    goOffline();
    const view = await mount();
    await act(() => view.result.current.report(accident));
    await waitFor(async () => expect((await readQueue(ME.id)).queue).toHaveLength(1));
    const raw = JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));
    expect(raw).toContain(`\\"victims\\":[\\"${W1}\\"]`);
    expect(raw).not.toMatch(/name/i);
    await view.unmount();
  });

  it('closed: no queue — nothing sent, even a report kept on the phone before', async () => {
    mockReady = false;
    // Made now, not at `NOW`: seven days after `NOW`, reading the queue drops it as too old, and the test failed from 18/12.
    await keepQueue(ME.id, [queued({ queuedAt: Date.now(), nextTryAt: Date.now() })]);
    api.onPost(URL).reply(answer(201));
    // Nothing under the flag reads the queue: only the session is mounted.
    const view = await mount(() => null);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.history.post).toEqual([]);
    expect((await readQueue(ME.id)).queue).toHaveLength(1);
    await view.unmount();
  });

  it('too old for the app: refused for good, the text still readable on the phone until the person takes it off', async () => {
    api.onPost(URL).reply(answer(400, [{ field: 'occurredAt', code: HSE_ERRORS.occurredTooLongAgo }]));
    const view = await mount();
    await act(() => view.result.current.report(nearMiss));
    await waitFor(() => expect(view.result.current.reports[0]?.refused).toBe('hse.refused.tooOld'));
    expect((await readQueue(ME.id)).queue[0]).toMatchObject({ description: nearMiss.description, refused: 'hse.refused.tooOld' });
    await act(async () => view.result.current.discard(view.result.current.reports[0]!.key));
    await waitFor(async () => expect((await readQueue(ME.id)).queue).toEqual([]));
    expect(bodies).toHaveLength(1);
    await view.unmount();
  });
});

describe('a queued report read from the phone', () => {
  it('only as this app writes it: an accident with its victims and severity, a near miss with neither', () => {
    expect(isQueuedReport(queued())).toBe(true);
    const { victims: _v, severity: _s, ...bare } = queued({ kind: HseEventKind.NEAR_MISS });
    expect(isQueuedReport(bare)).toBe(true);
    expect(isQueuedReport({ ...bare, severity: HseSeverity.SERIOUS })).toBe(false);
    expect(isQueuedReport(queued({ victims: [] }))).toBe(false);
    expect(isQueuedReport({ ...queued(), severity: undefined })).toBe(false);
    expect(isQueuedReport(queued({ victims: [W1, W1] }))).toBe(false);
    // A name beside a severity — the shape of before — is not what the app writes: left out.
    expect(isQueuedReport(queued({ victims: [{ id: W1, name: 'Hedi Jaziri' }] as never }))).toBe(false);
    expect(isQueuedReport(queued({ victims: ['Hedi Jaziri'] }))).toBe(false);
    expect(isQueuedReport(queued({ victims: Array.from({ length: 11 }, (_, n) => K(100 + n)) }))).toBe(false);
    expect(isQueuedReport(queued({ victims: [W1, W2] }))).toBe(true);
    expect(isQueuedReport(queued({ answerLost: true }))).toBe(true);
    expect(isQueuedReport({ ...queued(), answerLost: false })).toBe(false);
    expect(isQueuedReport({ ...queued(), photoIds: ['f1'] })).toBe(false);
    expect(isQueuedReport(queued({ key: 'k-1' }))).toBe(false);
    expect(isQueuedReport(queued({ description: '   ' }))).toBe(false);
    expect(isQueuedReport(queued({ description: 'x'.repeat(2_001) }))).toBe(false);
    expect(isQueuedReport(queued({ occurredAt: 'hier' }))).toBe(false);
    expect(isQueuedReport(queued({ kind: 'fire' as never }))).toBe(false);
    expect(isQueuedReport(queued({ refused: 'hse.refused.tooOld' }))).toBe(true);
    expect(isQueuedReport(queued({ refused: 'Texte libre' }))).toBe(false);
    expect(isQueuedReport(null)).toBe(false);
  });

  it('past seven days from when it was made, refused or not: given up', () => {
    const { fresh, dropped } = splitByAge([queued({ key: K(1), queuedAt: NOW - 8 * 86_400_000, refused: 'hse.refused.tooOld' }), queued({ key: K(2) })], NOW);
    expect(fresh.map((one) => one.key)).toEqual([K(2)]);
    expect(dropped.map((one) => one.key)).toEqual([K(1)]);
  });

  it('a failure: retried on a cut, a 5xx, 408 or 429; a 401 keeps it; the rest refused, by its code', () => {
    const api = (status: number, code?: string) => new ApiError(status, 'x', code ? [{ field: 'f', code, message: 'x' }] : undefined);
    expect(outcomeOf(new NetworkError(false), 0)).toEqual({ kind: 'retry', lost: true });
    for (const status of [500, 503, 408, 429]) {
      expect(outcomeOf(api(status), 0)).toEqual({ kind: 'retry', lost: true });
    }
    expect(outcomeOf(api(401), 0)).toEqual({ kind: 'session' });
    expect(outcomeOf(api(403), 0)).toEqual({ kind: 'refused', reason: 'hse.refused.forbidden' });
    expect(outcomeOf(api(400, HSE_ERRORS.victimNotOnWorksite), 0)).toEqual({ kind: 'refused', reason: 'hse.refused.victimNotOnWorksite' });
    expect(outcomeOf(api(400, HSE_ERRORS.occurredInFuture), 0)).toEqual({ kind: 'refused', reason: 'hse.refused.inFuture' });
    expect(outcomeOf(api(400, 'form.errors.invalid'), 0)).toEqual({ kind: 'refused', reason: 'hse.refused.other' });
    expect(outcomeOf(new Error('bug'), 0)).toEqual({ kind: 'retry', lost: false });
    expect(outcomeOf(new Error('bug'), LOCAL_ERROR_TRIES - 1)).toEqual({ kind: 'refused', reason: 'hse.refused.app' });
    expect(bodyOf(queued({ place: undefined, immediateActions: undefined }))).toEqual({ requestId: K(1), kind: 'accident', occurredAt: accident.occurredAt, description: accident.description, victims: [W1], severity: 'first_aid' });
  });
});

describe('a report’s photos (docs/36 §4, HSE-3)', () => {
  const FILES = `${BASE}/worksites/${WS}/files`;
  const F1 = '11111111-1111-4111-8111-111111111111';
  const F2 = '22222222-2222-4222-8222-222222222222';
  const uploads = () => api.history.post.filter((call) => call.url === FILES || `${BASE}${call.url}` === FILES);
  const kinds = () => uploads().map((call) => (call.data as FormData).get('kind'));
  const shelf = () => [...files.keys()].filter((name) => name.includes('/hse-'));
  beforeEach(() => {
    files.clear();
    files.set('file:///ready/a.jpg', { modificationTime: Date.now() });
    files.set('file:///ready/b.jpg', { modificationTime: Date.now() });
  });

  it('each sent first as an hse_photo, then the report points at them — and once sent, off the phone', async () => {
    let n = 0;
    api.onPost(FILES).reply(() => [201, { id: [F1, F2][n++] }]);
    api.onPost(URL).reply(answer(201));
    const view = await mount();
    await act(() => view.result.current.report(accident, ['file:///ready/a.jpg', 'file:///ready/b.jpg']));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(kinds()).toEqual(['hse_photo', 'hse_photo']);
    expect(bodies[0]).toMatchObject({ photoIds: [F1, F2] });
    // Moved, never copied: the prepared files are gone at once; sent, the shelf is empty.
    expect(files.has('file:///ready/a.jpg')).toBe(false);
    await waitFor(() => expect(shelf()).toEqual([]));
    await view.unmount();
  });

  it('a report sent again after a cut: its photos are not sent twice', async () => {
    api.onPost(FILES).reply(201, { id: F1 });
    api.onPost(URL).replyOnce(answer(503)).onPost(URL).reply(answer(201));
    const view = await mount();
    await act(() => view.result.current.report(nearMiss, ['file:///ready/a.jpg']));
    await waitFor(() => expect(bodies).toHaveLength(1));
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start + 10 * 60_000);
    await act(async () => goOffline());
    await act(async () => goOnline());
    await waitFor(() => expect(bodies).toHaveLength(2));
    clock.mockRestore();
    expect(uploads()).toHaveLength(1);
    expect(bodies[1]).toMatchObject({ photoIds: [F1] });
    await view.unmount();
  });

  it('its photos not taken (400 on photoIds): sent again from the phone, a few times, then said refused', async () => {
    api.onPost(FILES).reply(201, { id: F1 });
    api.onPost(URL).reply(answer(400, [{ field: 'photoIds', code: 'form.errors.invalid' }]));
    const view = await mount();
    await act(() => view.result.current.report(nearMiss, ['file:///ready/a.jpg']));
    await waitFor(() => expect(bodies).toHaveLength(1));
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now');
    for (let at = 1; at < LOCAL_ERROR_TRIES; at += 1) {
      clock.mockReturnValue(start + at * 30 * 60_000);
      await act(async () => goOffline());
      await act(async () => goOnline());
      await waitFor(() => expect(bodies).toHaveLength(at + 1));
    }
    await waitFor(() => expect(view.result.current.reports[0]?.refused).toBe('hse.refused.photos'));
    clock.mockRestore();
    // Each time sent again from the phone, as a new hse_photo.
    expect(uploads()).toHaveLength(LOCAL_ERROR_TRIES);
    await view.unmount();
  });

  describe('refused for its photos', () => {
    const refusedForPhotos = () => queued({ key: K(9), queuedAt: Date.now(), nextTryAt: Date.now(), photos: [{ id: K(301) }], resent: LOCAL_ERROR_TRIES, refused: 'hse.refused.photos' });
    beforeEach(async () => {
      await keepPhoto(ME.id, K(301), 'file:///ready/a.jpg', 'hse');
      await keepQueue(ME.id, [refusedForPhotos()]);
      api.onPost(FILES).reply(201, { id: F1 });
    });

    it('started again: its sends counted from none, not refused at the first', async () => {
      api.onPost(URL).reply(answer(400, [{ field: 'photoIds', code: 'form.errors.invalid' }]));
      const view = await mount();
      await waitFor(() => expect(view.result.current.reports).toHaveLength(1));
      await act(() => view.result.current.restart(K(9)));
      await waitFor(() => expect(view.result.current.reports[0]?.resent).toBe(1));
      expect(view.result.current.reports[0]?.refused).toBeUndefined();
      await view.unmount();
    });

    it('or sent without them, and they leave the phone', async () => {
      api.onPost(URL).reply(answer(201));
      const view = await mount();
      await waitFor(() => expect(view.result.current.reports).toHaveLength(1));
      await act(() => view.result.current.sendWithoutPhotos(K(9)));
      await waitFor(() => expect(bodies).toHaveLength(1));
      expect(bodies[0]).not.toHaveProperty('photoIds');
      expect(uploads()).toEqual([]);
      expect(shelf()).toEqual([]);
      await view.unmount();
    });
  });

  it('a photo that cannot be moved never costs the report: kept, waiting for the person', async () => {
    // Said at once, without waiting for the network.
    goOffline();
    const view = await mount();
    await act(() => view.result.current.report(nearMiss, ['file:///ready/gone.jpg', 'file:///ready/a.jpg']));
    expect(view.result.current.reports[0]?.photoLost).toBe(true);
    expect((await readQueue(ME.id)).queue).toHaveLength(1);
    expect(bodies).toEqual([]);
    await view.unmount();
  });

  it.each([
    [400, 'form.errors.unsupportedFile'],
    [400, 'form.errors.heicNotSupported'],
    [400, 'form.errors.fileTooLarge'],
  ])('a photo the API does not take (%s %s): the report held, not refused — sent without it on demand, the other with it', async (status, code) => {
    api.onPost(FILES).replyOnce(status, { statusCode: status, message: 'x', errors: [{ field: 'file', code, message: 'x' }] }).onPost(FILES).reply(201, { id: F2 });
    api.onPost(URL).reply(answer(201));
    const view = await mount();
    await act(() => view.result.current.report(nearMiss, ['file:///ready/a.jpg', 'file:///ready/b.jpg']));
    await waitFor(() => expect(view.result.current.reports[0]?.photoLost).toBe(true));
    expect(view.result.current.reports[0]?.refused).toBeUndefined();
    expect(bodies).toEqual([]);
    // Never sent again: off the phone at once, the other one still there.
    expect(shelf()).toHaveLength(1);
    // Read back as written: never taken for a value the app did not make.
    expect((await readQueue(ME.id)).queue).toHaveLength(1);
    await act(() => view.result.current.sendWithoutPhotos(view.result.current.reports[0]!.key));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ photoIds: [F2] });
    expect(uploads()).toHaveLength(2);
    await waitFor(() => expect(shelf()).toEqual([]));
    await view.unmount();
  });

  describe('the company’s space full (409 storageQuotaExceeded)', () => {
    const full = { statusCode: 409, message: 'x', errors: [{ field: 'file', code: 'form.errors.storageQuotaExceeded', message: 'x' }] };

    it('every photo stays on the phone; tried again on demand, under the same key, the one already sent not sent twice', async () => {
      api.onPost(FILES).replyOnce(201, { id: F1 }).onPost(FILES).replyOnce(409, full).onPost(FILES).reply(201, { id: F2 });
      api.onPost(URL).reply(answer(201));
      const view = await mount();
      await act(() => view.result.current.report(nearMiss, ['file:///ready/a.jpg', 'file:///ready/b.jpg']));
      await waitFor(() => expect(view.result.current.reports[0]?.refused).toBe('hse.refused.space'));
      const { key } = view.result.current.reports[0]!;
      expect(bodies).toEqual([]);
      expect(shelf()).toHaveLength(2);
      expect((await readQueue(ME.id)).queue).toHaveLength(1);

      await act(() => view.result.current.restart(key));
      await waitFor(() => expect(bodies).toHaveLength(1));
      expect(bodies[0]).toMatchObject({ requestId: key, photoIds: [F1, F2] });
      expect(uploads()).toHaveLength(3);
      await waitFor(() => expect(shelf()).toEqual([]));
      await view.unmount();
    });

    it('sent without those not sent yet on demand, the one already sent with it', async () => {
      api.onPost(FILES).replyOnce(201, { id: F1 }).onPost(FILES).reply(409, full);
      api.onPost(URL).reply(answer(201));
      const view = await mount();
      await act(() => view.result.current.report(nearMiss, ['file:///ready/a.jpg', 'file:///ready/b.jpg']));
      await waitFor(() => expect(view.result.current.reports[0]?.refused).toBe('hse.refused.space'));
      await act(() => view.result.current.sendWithoutPhotos(view.result.current.reports[0]!.key));
      await waitFor(() => expect(bodies).toHaveLength(1));
      expect(bodies[0]).toMatchObject({ photoIds: [F1] });
      await waitFor(() => expect(shelf()).toEqual([]));
      await view.unmount();
    });
  });

  it('an upload refused for another reason keeps its own words', async () => {
    api.onPost(FILES).reply(403, { statusCode: 403, message: 'x' });
    const view = await mount();
    await act(() => view.result.current.report(nearMiss, ['file:///ready/a.jpg']));
    await waitFor(() => expect(view.result.current.reports[0]?.refused).toBe('hse.refused.forbidden'));
    expect(view.result.current.reports[0]?.photoLost).toBeUndefined();
    await view.unmount();
  });

  it('too many photos: refused, never sent again', () => {
    expect(outcomeOf(new ApiError(400, 'x', [{ field: 'photoIds', code: HSE_ERRORS.tooManyPhotos, message: 'x' }]), 0)).toEqual({ kind: 'refused', reason: 'hse.refused.photos' });
  });

  it('a photo gone from the phone before it was sent: the report waits for the person, never sent without it', async () => {
    api.onPost(FILES).reply(201, { id: F1 });
    api.onPost(URL).reply(answer(201));
    goOffline();
    const view = await mount();
    await act(() => view.result.current.report(nearMiss, ['file:///ready/a.jpg']));
    files.clear();
    await act(async () => goOnline());
    await waitFor(() => expect(view.result.current.reports[0]?.photoLost).toBe(true));
    expect(bodies).toEqual([]);
    expect(uploads()).toEqual([]);
    await view.unmount();
  });

  it('taken off by the person: its photos with it', async () => {
    api.onPost(URL).reply(answer(400, [{ field: 'description', code: 'form.errors.invalid' }]));
    api.onPost(FILES).reply(201, { id: F1 });
    const view = await mount();
    await act(() => view.result.current.report(nearMiss, ['file:///ready/a.jpg']));
    await waitFor(() => expect(view.result.current.reports[0]?.refused).toBe('hse.refused.other'));
    const name = view.result.current.reports[0]!.photos![0]!.id;
    expect(hasPhoto(ME.id, name, 'hse')).toBe(true);
    await act(async () => view.result.current.discard(view.result.current.reports[0]!.key));
    expect(hasPhoto(ME.id, name, 'hse')).toBe(false);
    await view.unmount();
  });

  it('read back: a photo no report waits for goes, and those of a report past seven days with it', async () => {
    await keepPhoto(ME.id, K(201), 'file:///ready/a.jpg', 'hse');
    await keepPhoto(ME.id, K(202), 'file:///ready/b.jpg', 'hse');
    await keepQueue(ME.id, [queued({ key: K(2), photos: [{ id: K(201) }] })], NOW);
    await readQueue(ME.id, NOW);
    expect(hasPhoto(ME.id, K(201), 'hse')).toBe(true);
    expect(hasPhoto(ME.id, K(202), 'hse')).toBe(false);
    await readQueue(ME.id, NOW + 8 * 24 * 3_600_000);
    expect(hasPhoto(ME.id, K(201), 'hse')).toBe(false);
  });

  it('kept only as this app writes it: 0 to 6 photos by id, each once, nothing more', () => {
    const photo = (n: number) => ({ id: K(100 + n) });
    expect(isQueuedReport(queued({ photos: [photo(1), { ...photo(2), fileId: F1 }] }))).toBe(true);
    expect(isQueuedReport(queued({ photos: [1, 2, 3, 4, 5, 6, 7].map(photo) }))).toBe(false);
    expect(isQueuedReport(queued({ photos: [] }))).toBe(false);
    expect(isQueuedReport(queued({ photos: [photo(1), photo(1)] }))).toBe(false);
    expect(isQueuedReport({ ...queued(), photos: [{ ...photo(1), url: 'https://x' }] })).toBe(false);
    expect(isQueuedReport({ ...queued(), photos: [{ id: '../x' }] })).toBe(false);
    expect(bodyOf(queued(), [F1])).toMatchObject({ photoIds: [F1] });
    expect(bodyOf(queued())).not.toHaveProperty('photoIds');
  });
});
