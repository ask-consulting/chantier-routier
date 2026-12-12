import AsyncStorage from '@react-native-async-storage/async-storage';
import { AccessibilityInfo, PixelRatio } from 'react-native';
import { largeTextProblems } from '@/test/large-text';
import { Permission, STORAGE_QUOTA_EXCEEDED, type IMyWorksite } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { pendingWrites, resumeWrites } from '@/shared/offline/outbox';
import { files, File, holdMoves } from '@/test/file-system';
import { holdPreparation, manipulator, picked, resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { fillPhone } from '@/test/phone-full';
import { pressTwice } from '@/test/press-twice';
import { JournalQueueProvider } from './offline/queue-provider';
import { keepDay } from './offline/kept-day';
import { readQueue } from './offline/storage';
import { DroppedNotesBanner } from './ui/dropped-banner';
import { JournalScreen } from './ui/journal-screen';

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
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };
const worksite = (id: string, name: string) => ({ id, code: id.toUpperCase(), name, client: null, plannedStartDate: null, plannedEndDate: null, health: 'ok', progress: 0, plannedProgress: 0, delayDays: 0, phases: [], nextSteps: [], memberCount: 3 }) as IMyWorksite;
/** Writes the journal of 00000000-0000-4000-8000-0000000007a7; on villa, only reads the worksite. */
const WRITER = {
  accesses: [
    { profileId: 'p1', profileName: 'Chef', permissions: [Permission.WORKSITE_READ, Permission.JOURNAL_WRITE, Permission.JOURNAL_READ], allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] },
    { profileId: 'p2', profileName: 'Lecture', permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: ['villa'] },
  ],
};

let api: MockAdapter;
let renewals: MockAdapter;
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
  api.onGet(`${BASE}/me/access`).reply(200, WRITER);
  api.onGet(`${BASE}/my-worksites`).reply(200, [worksite('villa', 'Villa Gammarth'), worksite('00000000-0000-4000-8000-0000000007a7', 'RN7 nord')]);
});
afterEach(() => {
  jest.restoreAllMocks();
  resumeWrites();
  api.restore();
  renewals.restore();
});

async function open(locale: string | null = null) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <JournalQueueProvider>
          <I18nProvider accountLocale={locale} known>
            <DroppedNotesBanner />
            <JournalScreen />
          </I18nProvider>
        </JournalQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const posted = () => api.history.post.filter((request) => /\/journal\/\d{4}-\d{2}-\d{2}\/entries$/.test(request.url ?? '')).map((request) => JSON.parse(request.data as string));
const uploads = () => api.history.post.filter((request) => request.url?.endsWith('/worksites/00000000-0000-4000-8000-0000000007a7/files'));

describe('the site journal, a note', () => {
  it('is taken without network, with a photo, and leaves when the network is back — on the worksite it may write to', async () => {
    api.onPost(/\/worksites\/00000000-0000-4000-8000-0000000007a7\/files$/).reply(201, { id: 'f1' });
    api.onPost(/\/journal\/\d{4}-\d{2}-\d{2}\/entries$/).reply(201, { id: 'n1', late: false, clockAdjusted: false, taskDropped: false });
    await open();
    await screen.findByText('Incident');
    // Only 00000000-0000-4000-8000-0000000007a7 is writable: no worksite to choose.
    expect(screen.queryByText('Villa Gammarth')).toBeNull();
    await act(async () => goOffline());

    await fireEvent.press(screen.getByText('Incident'));
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), 'Canalisation touchée au PK 12.');
    picked.photos = [{ uri: 'file:///camera/a.jpg', name: 'a.jpg' }];
    files.set('file:///camera/a.jpg', { modificationTime: 0 });
    await fireEvent.press(screen.getByText('Ajouter une photo'));
    await screen.findByLabelText('Photo 1');
    // The camera's original, with its EXIF, is gone once prepared.
    expect(files.has('file:///camera/a.jpg')).toBe(false);
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    await fireEvent.press(screen.getByText('Garder la note'));

    expect(await screen.findByText('Note gardée sur le téléphone : elle part dès que le réseau le permet.')).toBeTruthy();
    // Beside the button pressed, not at the top of a long form — and read aloud.
    const page = JSON.stringify(screen.toJSON());
    expect(page.indexOf('Note gardée')).toBeGreaterThan(page.indexOf('Ajouter une photo'));
    expect(announce).toHaveBeenCalledWith('Note gardée sur le téléphone : elle part dès que le réseau le permet.');
    announce.mockRestore();
    expect(await screen.findByText('1 note pas encore envoyée')).toBeTruthy();
    expect(pendingWrites()).toBe(1);
    expect(posted()).toHaveLength(0);
    // The form is empty again; the photo is the queue's.
    expect(screen.queryByLabelText('Photo 1')).toBeNull();

    await act(async () => goOnline());
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toEqual(expect.objectContaining({ kind: 'incident', text: 'Canalisation touchée au PK 12.', photoFileIds: ['f1'], taskId: null }));
    expect(uploads()).toHaveLength(1);
    await waitFor(() => expect(screen.queryByText(/pas encore envoyée/)).toBeNull());
    expect([...files.keys()]).toEqual([]);
  });

  it('pressed twice in the same instant: one entry', async () => {
    const view = await open();
    await fireEvent.press(await screen.findByText('Incident'));
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), 'Canalisation touchée.');
    await act(async () => goOffline());
    await pressTwice(screen.getByText('Garder la note'));
    expect(await screen.findByText('1 note pas encore envoyée')).toBeTruthy();
    expect(pendingWrites()).toBe(1);
    await view.unmount();
  });

  it('a second note kept is said again: the same words, read aloud each time', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    // React Native's own mock underneath: it still counts what the tests before had read aloud.
    announce.mockClear();
    const kept = 'Note gardée sur le téléphone : elle part dès que le réseau le permet.';
    await open();
    await screen.findByText('Incident');
    await act(async () => goOffline());
    for (const times of [1, 2]) {
      await fireEvent.press(screen.getByText('Incident'));
      await fireEvent.changeText(screen.getByLabelText('Texte de la note'), `Note ${times}`);
      await fireEvent.press(screen.getByText('Garder la note'));
      await waitFor(() => expect(announce.mock.calls.filter(([said]) => said === kept)).toHaveLength(times));
    }
    announce.mockRestore();
  });

  it('the phone full: never « kept » — said to be in memory only', async () => {
    await open();
    await fireEvent.press(await screen.findByText('Incident'));
    await act(async () => goOffline());
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), 'Canalisation touchée.');
    const free = fillPhone();
    try {
      await fireEvent.press(screen.getByText('Garder la note'));
      expect(await screen.findByText('1 note pas encore envoyée')).toBeTruthy();
      // Under the form, and on the note's own row.
      expect(await screen.findAllByText(/^Le téléphone n’a pas pu garder cette saisie/)).toHaveLength(2);
      expect((await screen.findAllByText(/^Le téléphone n’a pas pu garder cette saisie/)).length).toBeGreaterThan(0);
      expect(screen.queryByText(/ardée sur le téléphone/)).toBeNull();
    } finally {
      free();
    }
  });

  it('keeps nothing made of punctuation only: the API would refuse it, as the web does', async () => {
    await open();
    await screen.findByText('Incident');
    await fireEvent.press(screen.getByText('Visite'));
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), '… !');
    await fireEvent.press(screen.getByText('Garder la note'));
    expect((await readQueue('u1')).queue).toEqual([]);
    // Not offered at all: never pressed, then refused.
    expect(screen.queryByText('Un champ de la note n’est pas accepté. Vérifiez la saisie.')).toBeNull();
  });

  it('a second photo that cannot be moved: the note is kept with the first, says one is lost, and goes without it when asked', async () => {
    api.onPost(/\/worksites\/00000000-0000-4000-8000-0000000007a7\/files$/).reply(201, { id: 'f1' });
    api.onPost(/\/journal\/\d{4}-\d{2}-\d{2}\/entries$/).reply(201, { id: 'n1', late: false, clockAdjusted: false, taskDropped: false });
    await open();
    await fireEvent.press(await screen.findByText('Incident'));
    await act(async () => goOffline());
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), 'Canalisation touchée.');
    for (const [at, name] of ['a', 'b'].entries()) {
      picked.photos = [{ uri: `file:///camera/${name}.jpg`, name: `${name}.jpg` }];
      files.set(`file:///camera/${name}.jpg`, { modificationTime: 0 });
      await fireEvent.press(screen.getByText('Ajouter une photo'));
      await screen.findByLabelText(`Photo ${at + 1}`);
    }
    const real = File.prototype.move;
    let moves = 0;
    const move = jest.spyOn(File.prototype, 'move').mockImplementation(function (this: File, target: File) {
      moves += 1;
      return moves === 1 ? real.call(this, target) : Promise.reject(new Error('disk is full'));
    });
    await fireEvent.press(screen.getByText('Garder la note'));
    expect(await screen.findByText(/Une photo n’est plus sur le téléphone/)).toBeTruthy();
    move.mockRestore();
    // Kept: the words are not typed again. The first photo on its shelf, no copy of the second.
    expect(screen.getByLabelText('Texte de la note').props.value).toBe('');
    const [kept] = (await readQueue('u1')).queue;
    expect(kept).toMatchObject({ text: 'Canalisation touchée.', photos: [{ id: expect.any(String) }, { id: expect.any(String), lost: true }] });
    expect(kept!.photos[0]).not.toHaveProperty('lost');
    expect([...files.keys()]).toEqual([expect.stringMatching(new RegExp(`/chantia-photos/u1/journal-${kept!.photos[0]!.id}\\.jpg$`))]);

    await act(async () => goOnline());
    expect(posted()).toHaveLength(0);
    // One photo goes: never said to leave without them.
    expect(screen.queryByText('Envoyer sans les photos')).toBeNull();
    expect(screen.getByText(/la note peut partir avec le reste/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Envoyer avec la photo qui reste'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0].photoFileIds).toEqual(['f1']);
  });

  it('keeps nothing until a kind and words are given — spaces are no words', async () => {
    await open();
    await screen.findByText('Incident');
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), '   ');
    await fireEvent.press(screen.getByText('Visite'));
    await fireEvent.press(screen.getByText('Garder la note'));
    expect((await readQueue('u1')).queue).toEqual([]);
  });

  it('offers to send without its photos, or give up, a note held for a photo gone from the phone', async () => {
    api.onPost(/\/worksites\/00000000-0000-4000-8000-0000000007a7\/files$/).reply(201, { id: 'f1' });
    api.onPost(/\/journal\/\d{4}-\d{2}-\d{2}\/entries$/).reply(201, { id: 'n1', late: false, clockAdjusted: false, taskDropped: false });
    await open();
    await screen.findByText('Incident');
    await act(async () => goOffline());
    await fireEvent.press(screen.getByText('Travaux faits'));
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), 'Couche de base, 120 m.');
    picked.photos = [{ uri: 'file:///camera/a.jpg', name: 'a.jpg' }];
    files.set('file:///camera/a.jpg', { modificationTime: 0 });
    await fireEvent.press(screen.getByText('Ajouter une photo'));
    await screen.findByLabelText('Photo 1');
    await fireEvent.press(screen.getByText('Garder la note'));
    await screen.findByText('1 note pas encore envoyée');
    // iOS emptied its caches.
    files.clear();

    await act(async () => goOnline());
    expect(await screen.findByText(/Une photo n’est plus sur le téléphone/)).toBeTruthy();
    expect(posted()).toHaveLength(0);
    await fireEvent.press(screen.getByText('Envoyer sans les photos'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0].photoFileIds).toEqual([]);
  });

  it.each([
    ['none sent yet', [], 'Envoyer sans les photos', []],
    ['one already sent', [{ id: 'f1' }], 'Envoyer avec la photo qui reste', ['f1']],
  ])('the company’s space full, %s: said, tried again, or sent with what was sent', async (_what, sent, button, ids) => {
    const FILES = /\/worksites\/00000000-0000-4000-8000-0000000007a7\/files$/;
    sent.forEach((file) => api.onPost(FILES).replyOnce(201, file));
    api.onPost(FILES).reply(409, { statusCode: 409, message: 'x', errors: [{ field: 'file', code: STORAGE_QUOTA_EXCEEDED, message: 'x' }] });
    api.onPost(/\/journal\/\d{4}-\d{2}-\d{2}\/entries$/).reply(201, { id: 'n1', late: false, clockAdjusted: false, taskDropped: false });
    await open();
    await fireEvent.press(await screen.findByText('Travaux faits'));
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), 'Couche de base, 120 m.');
    for (const number of [1, 2]) {
      picked.photos = [{ uri: `file:///camera/${number}.jpg`, name: `${number}.jpg` }];
      files.set(`file:///camera/${number}.jpg`, { modificationTime: 0 });
      await fireEvent.press(screen.getByText('Ajouter une photo'));
      await screen.findByLabelText(`Photo ${number}`);
    }
    await fireEvent.press(screen.getByText('Garder la note'));
    expect(await screen.findByText(/l’espace de l’entreprise pour les fichiers est plein/)).toBeTruthy();
    const uploads = () => api.history.post.filter((request) => FILES.test(request.url ?? '')).length;
    const before = uploads();
    await fireEvent.press(screen.getByText('Réessayer'));
    await waitFor(() => expect(uploads()).toBe(before + 1));
    expect(posted()).toHaveLength(0);
    await fireEvent.press(await screen.findByText(button));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0].photoFileIds).toEqual(ids);
  });

  it('deletes the camera’s original even when it could not be prepared', async () => {
    picked.photos = [{ uri: 'file:///camera/a.jpg', name: 'a.jpg' }];
    files.set('file:///camera/a.jpg', { modificationTime: 0 });
    manipulator.manipulateAsync.mockRejectedValueOnce(new Error('broken'));
    await open();
    await screen.findByText('Incident');
    await fireEvent.press(screen.getByText('Ajouter une photo'));
    expect(await screen.findByText('La photo n’a pas pu être préparée. Reprenez-la.')).toBeTruthy();
    expect(files.has('file:///camera/a.jpg')).toBe(false);
  });

  it('left right after it is saved, its photo still being moved: the photo stays with it', async () => {
    await open();
    await fireEvent.press(await screen.findByText('Incident'));
    await act(async () => goOffline());
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), 'Canalisation touchée.');
    picked.photos = [{ uri: 'file:///camera/a.jpg', name: 'a.jpg' }];
    files.set('file:///camera/a.jpg', { modificationTime: 0 });
    await fireEvent.press(screen.getByText('Ajouter une photo'));
    await screen.findByLabelText('Photo 1');
    const letGo = holdMoves();
    await fireEvent.press(screen.getByText('Garder la note'));
    await screen.unmount();
    letGo();
    await waitFor(() => expect([...files.keys()]).toEqual([expect.stringContaining('/chantia-photos/')]));
  });

  it('left right after it is saved, and the photo cannot be moved: no copy stays on the phone', async () => {
    await open();
    await fireEvent.press(await screen.findByText('Incident'));
    await act(async () => goOffline());
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), 'Canalisation touchée.');
    picked.photos = [{ uri: 'file:///camera/a.jpg', name: 'a.jpg' }];
    files.set('file:///camera/a.jpg', { modificationTime: 0 });
    await fireEvent.press(screen.getByText('Ajouter une photo'));
    await screen.findByLabelText('Photo 1');
    const letGo = holdMoves();
    await fireEvent.press(screen.getByText('Garder la note'));
    await screen.unmount();
    letGo('refused');
    await waitFor(() => expect([...files.keys()]).toEqual([]));
  });

  it('left while its photo is made ready: no copy stays on the phone', async () => {
    await open();
    await screen.findByText('Incident');
    const finish = holdPreparation();
    files.set('file:///camera/late.jpg', { modificationTime: 0 });
    picked.photos = [{ uri: 'file:///camera/late.jpg', name: 'late.jpg' }];
    await fireEvent.press(screen.getByText('Ajouter une photo'));
    await waitFor(() => expect(manipulator.manipulateAsync).toHaveBeenCalledTimes(1));
    await screen.unmount();
    await act(async () => finish());
    await waitFor(() => expect([...files.keys()]).toEqual([]));
  });

  it('leaves no photo behind when the form is left without keeping the note', async () => {
    picked.photos = [{ uri: 'file:///camera/a.jpg', name: 'a.jpg' }];
    files.set('file:///camera/a.jpg', { modificationTime: 0 });
    const shown = await open();
    await screen.findByText('Incident');
    await fireEvent.press(screen.getByText('Ajouter une photo'));
    await screen.findByLabelText('Photo 1');
    expect([...files.keys()]).toEqual(['file:///camera/a.jpg.jpeg']);
    await shown.unmount();
    expect([...files.keys()]).toEqual([]);
  });

  it('says before it is taken that a note on a day read as closed will be added as late', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(new Date());
    const day = { worksiteId: '00000000-0000-4000-8000-0000000007a7', date: today, version: 0, weather: null, badWeatherDay: false, badWeatherReason: null, facts: { present: 0, absent: 0, notRecorded: 0, attendanceValidated: false, equipment: 0, deliveries: [] }, entries: [], closedByLabel: null };
    await keepDay('u1', '00000000-0000-4000-8000-0000000007a7', { ...day, closedAt: new Date().toISOString() });
    await open();
    expect(await screen.findByText('Journée close : votre note sera ajoutée comme tardive.')).toBeTruthy();
  });

  it('says nothing of the kind when the day read was not closed', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(new Date());
    await keepDay('u1', '00000000-0000-4000-8000-0000000007a7', { worksiteId: '00000000-0000-4000-8000-0000000007a7', date: today, version: 0, weather: null, badWeatherDay: false, badWeatherReason: null, facts: { present: 0, absent: 0, notRecorded: 0, attendanceValidated: false, equipment: 0, deliveries: [] }, entries: [], closedAt: null, closedByLabel: null });
    await open();
    await screen.findByText('Incident');
    await new Promise((done) => setTimeout(done, 50));
    expect(screen.queryByText(/Journée close/)).toBeNull();
  });

  const PLAN = {
    tasks: [
      { id: '11111111-1111-4111-8111-111111111111', level: 'lot', label: 'Terrassement', isControl: false, plannedStart: null, plannedEnd: null, progress: 0, children: [
        { id: '22222222-2222-4222-8222-222222222222', level: 'task', label: 'Déblais', isControl: false, plannedStart: null, plannedEnd: null, progress: 0, children: [] },
      ] },
    ],
  };
  const DEBLAIS = '22222222-2222-4222-8222-222222222222';

  it('names the task the note is on, as the plan names it — none chosen, the note is the day’s', async () => {
    api.onGet(/\/worksites\/00000000-0000-4000-8000-0000000007a7\/plan$/).reply(200, PLAN);
    api.onPost(/\/journal\/\d{4}-\d{2}-\d{2}\/entries$/).reply(201, { id: 'n1', late: false, clockAdjusted: false, taskDropped: false });
    await open();
    await fireEvent.press(await screen.findByText('Terrassement › Déblais'));
    await fireEvent.press(screen.getByText('Travaux faits'));
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), 'Déblais, 80 m³.');
    await fireEvent.press(screen.getByText('Garder la note'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0].taskId).toBe(DEBLAIS);

    // The next note starts on the day again.
    expect(await screen.findByText('Toute la journée')).toBeTruthy();
    await fireEvent.press(screen.getByText('Visite'));
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), 'Visite du bureau de contrôle.');
    await fireEvent.press(screen.getByText('Garder la note'));
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted()[1].taskId).toBeNull();
  });

  it('never sends one worksite’s task with a note on another', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ ...WRITER.accesses[0], worksiteIds: ['00000000-0000-4000-8000-0000000007a7', 'villa'] }] });
    api.onGet(/\/worksites\/00000000-0000-4000-8000-0000000007a7\/plan$/).reply(200, PLAN);
    api.onGet(/\/worksites\/villa\/plan$/).reply(200, { tasks: [] });
    api.onPost(/\/journal\/\d{4}-\d{2}-\d{2}\/entries$/).reply(201, { id: 'n1', late: false, clockAdjusted: false, taskDropped: false });
    await open();
    await fireEvent.press(await screen.findByText('RN7 nord'));
    await fireEvent.press(await screen.findByText('Terrassement › Déblais'));
    await fireEvent.press(screen.getByText('Villa Gammarth'));
    await fireEvent.press(screen.getByText('Note'));
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), 'Livraison de sable.');
    await fireEvent.press(screen.getByText('Garder la note'));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0].taskId).toBeNull();
  });

  it('says a note was kept without its task, gone from the plan meanwhile — until read', async () => {
    api.onGet(/\/worksites\/00000000-0000-4000-8000-0000000007a7\/plan$/).reply(200, PLAN);
    api.onPost(/\/journal\/\d{4}-\d{2}-\d{2}\/entries$/).reply(201, { id: 'n1', late: false, clockAdjusted: false, taskDropped: true });
    await open();
    await fireEvent.press(await screen.findByText('Terrassement › Déblais'));
    await fireEvent.press(screen.getByText('Incident'));
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), 'Engin en panne.');
    await fireEvent.press(screen.getByText('Garder la note'));
    expect(await screen.findByText('1 note a été gardée sans sa tâche : la tâche n’est plus au planning du chantier.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Compris'));
    expect(screen.queryByText(/gardée sans sa tâche/)).toBeNull();
  });

  it('takes the note on the day when the plan cannot be read — offline, no task to choose', async () => {
    await open();
    await screen.findByText('Incident');
    expect(screen.queryByText('Toute la journée')).toBeNull();
  });

  it('says so to whoever writes the journal of no worksite', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, { accesses: [WRITER.accesses[1]] });
    await open();
    expect(await screen.findByText('Vous n’écrivez dans le journal d’aucun chantier.')).toBeTruthy();
  });

  it('speaks Arabic, the shared labels included', async () => {
    await open('ar');
    expect(await screen.findByText('حادث')).toBeTruthy();
    expect(screen.getByText('سجّل الملاحظة')).toBeTruthy();
    expect(screen.getByLabelText('الملاحظة')).toBeTruthy();
  });
});

describe('the site journal, with a larger text (fontScale 1.3 and 2)', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([1.3, 2])('at %s: nothing cut, nothing held small, every target 44 pt — the kinds, the note, its photo', async (scale) => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(scale);
    await open();
    await screen.findByText('Incident');
    expect(largeTextProblems()).toEqual([]);
    await fireEvent.press(screen.getByText('Incident'));
    await fireEvent.changeText(screen.getByLabelText('Texte de la note'), 'Canalisation touchée au PK 12.');
    picked.photos = [{ uri: 'file:///camera/a.jpg', name: 'a.jpg' }];
    files.set('file:///camera/a.jpg', { modificationTime: 0 });
    await fireEvent.press(screen.getByText('Ajouter une photo'));
    await screen.findByLabelText('Photo 1');
    expect(largeTextProblems()).toEqual([]);
  });
});
