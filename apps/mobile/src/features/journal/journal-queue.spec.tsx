import { JournalEntryKind, STORAGE_QUOTA_EXCEEDED } from '@chantia/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { pendingWrites, resumeWrites, stopWrites } from '@/shared/offline/outbox';
import { files } from '@/test/file-system';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { LOCAL_ERROR_TRIES } from './offline/queue';
import { JournalQueueProvider, useJournalQueue, type NewNote } from './offline/queue-provider';
import { readQueue } from './offline/storage';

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
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };
const FILES_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`;
const ENTRIES_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/journal/2026-12-07/entries`;
const NOTE_KEY = '0b7c2f4e-9a1d-4c3b-8e5f-6a7b8c9d0e1f';
const NOTE: NewNote = { key: NOTE_KEY, worksiteId: '00000000-0000-4000-8000-0000000007a7', date: '2026-12-07', kind: JournalEntryKind.INCIDENT, text: 'Canalisation touchée au PK 12.', taskId: 't1', notedAt: '2026-12-07T08:30:00.000Z' };
const taken = (over: object = {}) => ({ id: 'n1', date: '2026-12-07', late: false, clockAdjusted: false, taskDropped: false, ...over });

let api: MockAdapter;
let renewals: MockAdapter;
const probe: { queue?: ReturnType<typeof useJournalQueue> } = {};
function Probe() {
  const value = useJournalQueue();
  useEffect(() => {
    probe.queue = value;
  }, [value]);
  return null;
}
/** The queue as the app holds it now. */
const q = () => probe.queue!;
beforeEach(async () => {
  resetMocks();
  mockKeys = 0;
  files.clear();
  await AsyncStorage.clear();
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [] });
});
afterEach(() => {
  // A moved clock never outlives its test, even one that failed midway.
  jest.restoreAllMocks();
  resumeWrites();
  api.restore();
  renewals.restore();
});

async function open() {
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionProvider>
        <JournalQueueProvider>
          <Probe />
        </JournalQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(api.history.get.some((request) => request.url?.endsWith('/auth/me'))).toBe(true));
  await act(() => new Promise((done) => setTimeout(done, 0)));
}
/** A note taken offline, with photos prepared (EXIF gone) at these places. */
async function takeOffline(...photos: string[]) {
  goOffline();
  for (const uri of photos) {
    files.set(uri, { modificationTime: 0 });
  }
  await act(() => q().record(NOTE, photos));
}
const uploads = () => api.history.post.filter((request) => request.url?.endsWith('/worksites/00000000-0000-4000-8000-0000000007a7/files'));
const posted = () => api.history.post.filter((request) => request.url?.endsWith('/journal/2026-12-07/entries')).map((request) => JSON.parse(request.data as string));
const shelf = () => [...files.keys()].filter((uri) => uri.includes('/journal-'));
const back = () => act(async () => goOnline());

describe('the journal’s notes, offline', () => {
  it('keeps the note and its photos without network, then sends each photo once and the note under its key', async () => {
    api.onPost(FILES_URL).replyOnce(201, { id: 'f1' }).onPost(FILES_URL).replyOnce(201, { id: 'f2' });
    api.onPost(ENTRIES_URL).reply(201, taken());
    await open();
    await takeOffline('file:///prepared/a.jpg', 'file:///prepared/b.jpg');
    expect(api.history.post).toHaveLength(0);
    expect(pendingWrites()).toBe(1);
    // Moved, never copied: the shelf holds them, the prepared files are gone.
    expect(shelf()).toHaveLength(2);
    expect(files.has('file:///prepared/a.jpg')).toBe(false);

    await back();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toEqual({ clientId: NOTE_KEY, kind: 'incident', text: 'Canalisation touchée au PK 12.', taskId: 't1', photoFileIds: ['f1', 'f2'], notedAt: '2026-12-07T08:30:00.000Z' });
    expect(uploads()).toHaveLength(2);
    await waitFor(() => expect(q().notes).toHaveLength(0));
    expect(shelf()).toEqual([]);
    expect(pendingWrites()).toBe(0);
  });

  it('sends again under the same key after a server error, the photos not sent twice', async () => {
    api.onPost(FILES_URL).reply(201, { id: 'f1' });
    api.onPost(ENTRIES_URL).replyOnce(500, {}).onPost(ENTRIES_URL).reply(200, taken());
    await open();
    await takeOffline('file:///prepared/a.jpg');
    await back();
    await waitFor(() => expect(posted()).toHaveLength(1));
    await waitFor(() => expect(q().notes[0]?.attempts).toBe(1));

    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 6_000);
    await act(async () => goOffline());
    await back();
    await waitFor(() => expect(posted()).toHaveLength(2));
    jest.restoreAllMocks();
    expect(posted()[1].clientId).toBe(posted()[0].clientId);
    expect(uploads()).toHaveLength(1);
  });

  it('sends a photo again from the phone when the API no longer has it', async () => {
    api.onPost(FILES_URL).replyOnce(201, { id: 'f1' }).onPost(FILES_URL).reply(201, { id: 'f9' });
    api
      .onPost(ENTRIES_URL)
      .replyOnce(400, { message: 'x', errors: [{ field: 'photoFileIds', code: 'journal.errors.photoGone' }] })
      .onPost(ENTRIES_URL)
      .reply(201, taken());
    await open();
    await takeOffline('file:///prepared/a.jpg');
    await back();
    await waitFor(() => expect(posted()).toHaveLength(1));
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 6_000);
    await act(async () => goOffline());
    await back();
    await waitFor(() => expect(posted()).toHaveLength(2));
    jest.restoreAllMocks();
    expect(posted()[1].photoFileIds).toEqual(['f9']);
    expect(uploads()).toHaveLength(2);
  });

  it('sends its photos again a few times when the API keeps losing them, then holds the note for the person — never without end', async () => {
    let id = 0;
    api.onPost(FILES_URL).reply(() => [201, { id: `f${(id += 1)}` }]);
    api
      .onPost(ENTRIES_URL)
      .replyOnce(400, { message: 'x', errors: [{ field: 'photoFileIds', code: 'journal.errors.photoGone' }] })
      .onPost(ENTRIES_URL)
      .replyOnce(400, { message: 'x', errors: [{ field: 'photoFileIds', code: 'journal.errors.photoGone' }] })
      .onPost(ENTRIES_URL)
      .replyOnce(400, { message: 'x', errors: [{ field: 'photoFileIds', code: 'journal.errors.photoGone' }] })
      .onPost(ENTRIES_URL)
      .replyOnce(400, { message: 'x', errors: [{ field: 'photoFileIds', code: 'journal.errors.photoGone' }] })
      .onPost(ENTRIES_URL)
      .replyOnce(400, { message: 'x', errors: [{ field: 'photoFileIds', code: 'journal.errors.photoGone' }] })
      .onPost(ENTRIES_URL)
      .reply(201, taken());
    await open();
    await takeOffline('file:///prepared/a.jpg');
    await back();
    let now = Date.now();
    for (let sent = 1; sent < LOCAL_ERROR_TRIES; sent += 1) {
      await waitFor(() => expect(posted()).toHaveLength(sent));
      await waitFor(() => expect(q().notes[0]?.resent).toBe(sent));
      now += 10 * 60_000;
      jest.spyOn(Date, 'now').mockReturnValue(now);
      await act(async () => goOffline());
      await back();
    }
    // Not refused with « give up » as the only way out: held, as for a lost photo.
    await waitFor(() => expect(q().notes[0]?.photos[0]?.rejected).toBe(true));
    expect(q().notes[0]?.refused).toBeUndefined();
    expect(posted()).toHaveLength(LOCAL_ERROR_TRIES);
    expect(uploads()).toHaveLength(LOCAL_ERROR_TRIES);
    // Each time its own photo, sent anew from the phone.
    expect(posted().map((body) => body.photoFileIds)).toEqual(Array.from({ length: LOCAL_ERROR_TRIES }, (_, at) => [`f${at + 1}`]));
    await act(async () => goOffline());
    await back();
    expect(posted()).toHaveLength(LOCAL_ERROR_TRIES);

    // The person sends it without them: the note goes, the photo leaves the phone.
    await act(async () => q().sendWithoutHeldPhotos(NOTE_KEY));
    await waitFor(() => expect(posted()).toHaveLength(LOCAL_ERROR_TRIES + 1));
    expect(posted()[LOCAL_ERROR_TRIES].photoFileIds).toEqual([]);
    await waitFor(() => expect(q().notes).toHaveLength(0));
    expect(shelf()).toEqual([]);
  });

  it('holds a note whose photo left the phone: sent without it only when the person says so', async () => {
    api.onPost(FILES_URL).reply(201, { id: 'f1' });
    api.onPost(ENTRIES_URL).reply(201, taken());
    await open();
    await takeOffline('file:///prepared/a.jpg', 'file:///prepared/b.jpg');
    // iOS emptied its caches: one of the two is gone.
    files.delete(shelf()[1]!);
    await back();
    await waitFor(() => expect(q().notes[0]?.photos.some((photo) => photo.lost)).toBe(true));
    await act(async () => goOffline());
    await back();
    expect(posted()).toHaveLength(0);

    await act(async () => q().sendWithoutHeldPhotos(NOTE_KEY));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0].photoFileIds).toEqual(['f1']);
  });

  describe('the company’s space full (409 storageQuotaExceeded)', () => {
    const full = { statusCode: 409, message: 'x', errors: [{ field: 'file', code: STORAGE_QUOTA_EXCEEDED, message: 'x' }] };

    it('every photo stays on the phone, nothing is sent on its own; tried again on demand, whole, the one already sent not sent twice', async () => {
      api.onPost(FILES_URL).replyOnce(201, { id: 'f1' }).onPost(FILES_URL).replyOnce(409, full).onPost(FILES_URL).reply(201, { id: 'f2' });
      api.onPost(ENTRIES_URL).reply(201, taken());
      await open();
      await takeOffline('file:///prepared/a.jpg', 'file:///prepared/b.jpg');
      await back();
      await waitFor(() => expect(q().notes[0]?.refused).toBe('storageFull.note'));
      expect(shelf()).toHaveLength(2);
      expect((await readQueue('u1')).queue).toHaveLength(1);
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 600_000);
      await act(async () => goOffline());
      await back();
      expect([uploads().length, posted().length]).toEqual([2, 0]);

      await act(async () => q().retry(NOTE_KEY));
      await waitFor(() => expect(posted()).toEqual([expect.objectContaining({ clientId: NOTE_KEY, photoFileIds: ['f1', 'f2'] })]));
      expect(uploads()).toHaveLength(3);
      await waitFor(() => expect(shelf()).toEqual([]));
    });

    it('sent without those not sent yet on demand only, under the same key, the one already sent with it', async () => {
      api.onPost(FILES_URL).replyOnce(201, { id: 'f1' }).onPost(FILES_URL).reply(409, full);
      api.onPost(ENTRIES_URL).reply(201, taken());
      await open();
      await takeOffline('file:///prepared/a.jpg', 'file:///prepared/b.jpg');
      await back();
      await waitFor(() => expect(q().notes[0]?.refused).toBe('storageFull.note'));
      await act(async () => q().sendWithoutHeldPhotos(NOTE_KEY));
      await waitFor(() => expect(posted()).toEqual([expect.objectContaining({ clientId: NOTE_KEY, photoFileIds: ['f1'] })]));
      expect(uploads()).toHaveLength(2);
      await waitFor(() => expect(shelf()).toEqual([]));
    });

    it('sent without an answer: never changed under its key, nor sent before its time', async () => {
      api.onPost(FILES_URL).reply(201, { id: 'f1' });
      api.onPost(ENTRIES_URL).networkErrorOnce().onPost(ENTRIES_URL).reply(201, taken());
      await open();
      await takeOffline('file:///prepared/a.jpg');
      await back();
      await waitFor(() => expect(q().notes[0]?.attempts).toBe(1));
      await act(async () => {
        q().sendWithoutHeldPhotos(NOTE_KEY);
        q().retry(NOTE_KEY);
      });
      expect(posted()).toHaveLength(1);
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 6_000);
      await act(async () => goOffline());
      await back();
      await waitFor(() => expect(posted()).toHaveLength(2));
      expect(posted()[1]).toEqual(posted()[0]);
    });
  });

  it('records nothing given up while its photo was going up, and its photos leave the phone', async () => {
    let answer: (value: [number, object]) => void = () => undefined;
    api.onPost(FILES_URL).reply(() => new Promise((resolve) => (answer = resolve)));
    api.onPost(ENTRIES_URL).reply(201, taken());
    await open();
    await takeOffline('file:///prepared/a.jpg');
    await back();
    await waitFor(() => expect(uploads()).toHaveLength(1));
    await act(async () => q().discard(NOTE_KEY));
    await act(async () => answer([201, { id: 'f1' }]));
    await act(() => new Promise((done) => setTimeout(done, 50)));

    expect(posted()).toHaveLength(0);
    // Before the queue is read back, which would tidy an orphan photo itself.
    expect(shelf()).toEqual([]);
    expect((await readQueue('u1')).queue).toEqual([]);
  });

  it('sends nothing once the account is being left while a photo goes up', async () => {
    let answer: (value: [number, object]) => void = () => undefined;
    api.onPost(FILES_URL).reply(() => new Promise((resolve) => (answer = resolve)));
    await open();
    await takeOffline('file:///prepared/a.jpg');
    await back();
    await waitFor(() => expect(uploads()).toHaveLength(1));
    await act(async () => {
      stopWrites();
      answer([201, { id: 'f1' }]);
    });
    expect(posted()).toHaveLength(0);
    expect((await readQueue('u1')).queue.map((note) => note.key)).toEqual([NOTE_KEY]);
  });

  it('sends a refused key again as a new note, its photos already sent with it', async () => {
    api.onPost(FILES_URL).reply(201, { id: 'f1' });
    api
      .onPost(ENTRIES_URL)
      .replyOnce(409, { message: 'x', errors: [{ field: 'clientId', code: 'journal.errors.clientIdTaken' }] })
      .onPost(ENTRIES_URL)
      .reply(201, taken());
    await open();
    await takeOffline('file:///prepared/a.jpg');
    await back();
    await waitFor(() => expect(q().notes[0]?.refused).toBe('journal.errors.clientIdTaken'));
    expect(pendingWrites()).toBe(0);

    await act(async () => q().restart(NOTE_KEY));
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted()[1].clientId).not.toBe(NOTE_KEY);
    expect(posted()[1].photoFileIds).toEqual(['f1']);
    expect(uploads()).toHaveLength(1);
  });

  it('sends its photo again when the API holds that file as another note’s: the note is not taken until then', async () => {
    api.onPost(FILES_URL).replyOnce(201, { id: 'f1' }).onPost(FILES_URL).reply(201, { id: 'f2' });
    api
      .onPost(ENTRIES_URL)
      .replyOnce(409, { message: 'x', errors: [{ field: 'photoFileIds', code: 'journal.errors.photoTaken' }] })
      .onPost(ENTRIES_URL)
      .reply(201, taken());
    await open();
    await takeOffline('file:///prepared/a.jpg');
    await back();
    await waitFor(() => expect(q().notes[0]?.resent).toBe(1));
    expect(q().notes[0]?.refused).toBeUndefined();
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 6_000);
    await act(async () => goOffline());
    await back();
    await waitFor(() => expect(posted()).toHaveLength(2));
    jest.restoreAllMocks();
    expect(posted()[1]).toEqual(expect.objectContaining({ clientId: NOTE_KEY, photoFileIds: ['f2'] }));
    await waitFor(() => expect(q().notes).toHaveLength(0));
  });

  it('holds the note when the file is another note’s and its photo has left the phone: the person chooses', async () => {
    api.onPost(FILES_URL).reply(201, { id: 'f1' });
    api.onPost(ENTRIES_URL).replyOnce(409, { message: 'x', errors: [{ field: 'photoFileIds', code: 'journal.errors.photoTaken' }] });
    await open();
    await takeOffline('file:///prepared/a.jpg');
    await back();
    await waitFor(() => expect(q().notes[0]?.resent).toBe(1));
    files.clear();
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 6_000);
    await act(async () => goOffline());
    await back();
    await waitFor(() => expect(q().notes[0]?.photos[0]?.lost).toBe(true));
    jest.restoreAllMocks();
    expect(posted()).toHaveLength(1);
    expect(q().notes[0]?.refused).toBeUndefined();
  });

  it('restarts only a note refused for its key: any other refusal stays as it is', async () => {
    api.onPost(FILES_URL).reply(201, { id: 'f1' });
    api.onPost(ENTRIES_URL).reply(403, {});
    await open();
    await takeOffline('file:///prepared/a.jpg');
    await back();
    await waitFor(() => expect(q().notes[0]?.refused).toBe('journal.errors.notYours'));

    await act(async () => q().restart(NOTE_KEY));
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(q().notes.map((note) => [note.key, note.refused])).toEqual([[NOTE_KEY, 'journal.errors.notYours']]);
    expect(posted()).toHaveLength(1);
  });

  it('refuses at once a note it could not read back — nothing kept, its photo left where it was', async () => {
    await open();
    goOffline();
    files.set('file:///prepared/a.jpg', { modificationTime: 0 });
    await expect(act(() => q().record({ ...NOTE, text: '   ' }, ['file:///prepared/a.jpg']))).rejects.toThrow();
    expect(q().notes).toEqual([]);
    expect((await readQueue('u1')).queue).toEqual([]);
    expect(shelf()).toEqual([]);
    expect(files.has('file:///prepared/a.jpg')).toBe(true);
  });
});
