import AsyncStorage from '@react-native-async-storage/async-storage';
import { JournalEntryKind, JournalWeather, Permission, type IJournalDay, type IJournalEntry } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { goOffline, goOnline } from '@/test/network';
import { keepDay, keptOf, readDay } from './offline/kept-day';
import { keep } from '@/shared/offline/device-store';
import { useState } from 'react';
import { JournalDay } from './ui/journal-day';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const entry = (more: Partial<IJournalEntry>): IJournalEntry => ({
  id: 'e1',
  date: '2026-12-05',
  kind: JournalEntryKind.WORK_DONE,
  text: 'Couche de base, 120 m.',
  taskId: null,
  taskLabel: null,
  taskDropped: false,
  photos: [],
  correctsEntryId: null,
  authorId: 'u2',
  authorLabel: 'Karim T.',
  notedAt: '2026-12-05T08:10:00.000Z',
  clockAdjusted: false,
  receivedAt: '2026-12-05T08:10:05.000Z',
  late: false,
  withdrawnAt: null,
  withdrawnByLabel: null,
  withdrawnReason: null,
  ...more,
});
const DAY: IJournalDay = {
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
  date: '2026-12-05',
  version: 1,
  weather: JournalWeather.RAIN,
  badWeatherDay: true,
  badWeatherReason: 'Pluie toute la matinée',
  facts: { present: 12, absent: 2, notRecorded: 1, attendanceValidated: true, equipment: 3, deliveries: [{ id: 'd1', reference: 'BL-204' }] },
  entries: [
    entry({}),
    entry({ id: 'e2', kind: JournalEntryKind.INCIDENT, text: 'Canalisation touchée.', notedAt: '2026-12-05T09:00:00.000Z', withdrawnAt: '2026-12-05T10:00:00.000Z', withdrawnByLabel: 'Amel B.', withdrawnReason: 'Doublon' }),
    entry({ id: 'e3', text: 'Plutôt 110 m.', correctsEntryId: 'e1', late: true, clockAdjusted: true, notedAt: '2026-12-05T17:00:00.000Z', photos: [{ fileId: 'f1', url: 'https://files.test/f1?sig=1', expiresAt: '2026-12-05T18:00:00.000Z' }] }),
  ],
  closedAt: '2026-12-05T16:30:00.000Z',
  closedByLabel: 'Amel B.',
};

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  await AsyncStorage.clear();
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null });
  // journal:read: the page is read under it (GET …/journal/:date) — what the phone kept of it goes without it.
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Lecture', permissions: [Permission.WORKSITE_READ, Permission.JOURNAL_READ], allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] }] });
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

const siteToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(new Date());
const days = () => api.history.get.filter((request) => /\/journal\/\d{4}-\d{2}-\d{2}$/.test(request.url ?? '')).map((request) => request.url);

async function open(date = '2026-12-05', onDay = jest.fn(), locale: string | null = null) {
  await render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          <JournalDay worksiteId="00000000-0000-4000-8000-0000000007a7" date={date} onDay={onDay} />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  return onDay;
}

/** The page, walking from day to day as the route would. */
function Walk({ from }: { from: string }) {
  const [date, setDate] = useState(from);
  return <JournalDay worksiteId="00000000-0000-4000-8000-0000000007a7" date={date} onDay={setDate} />;
}
async function walk(from: string) {
  await render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <I18nProvider accountLocale={null} known>
          <Walk from={from} />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

describe('a day’s page of the journal', () => {
  it('shows its weather, what the app knows of it, and its notes — withdrawn, corrected, late, as such', async () => {
    api.onGet(/\/worksites\/00000000-0000-4000-8000-0000000007a7\/journal\/2026-12-05$/).reply(200, DAY);
    await open();
    expect(await screen.findByText('Close par Amel B. à 17:30')).toBeTruthy();
    expect(screen.getByText(/Météo : Pluie/)).toBeTruthy();
    expect(screen.getByText(/Pluie toute la matinée/)).toBeTruthy();
    expect(screen.getByText('Pointage : 12 présents, 2 absents, 1 non pointés')).toBeTruthy();
    expect(screen.getByText('Pointage validé')).toBeTruthy();
    expect(screen.getByText('3 engins affectés')).toBeTruthy();
    expect(screen.getByText('Livraisons : BL-204')).toBeTruthy();
    expect(screen.getByText('Retirée par Amel B. : Doublon')).toBeTruthy();
    expect(screen.getByText('Corrige la note de Karim T. de 09:10')).toBeTruthy();
    // And on the note corrected: not to be read as it stands.
    expect(screen.getByText('Corrigée par la note de 18:00 (Karim T.)')).toBeTruthy();
    expect(screen.getByText('Tardive')).toBeTruthy();
    expect(screen.getByText('Heure du téléphone corrigée par le serveur')).toBeTruthy();
    expect(screen.getByLabelText('Photo 1')).toBeTruthy();
  });

  it('reads the page again for fresh photo links when one no longer loads — once, never in a loop', async () => {
    api.onGet(/\/worksites\/00000000-0000-4000-8000-0000000007a7\/journal\/2026-12-05$/).reply(200, DAY);
    await open();
    const photo = await screen.findByLabelText('Photo 1');
    expect(photo.props.cachePolicy).toBe('none');
    await fireEvent(photo, 'error', { nativeEvent: { error: 'gone' } });
    await waitFor(() => expect(days()).toHaveLength(2));
    await fireEvent(await screen.findByLabelText('Photo 1'), 'error', { nativeEvent: { error: 'gone' } });
    await new Promise((done) => setTimeout(done, 50));
    expect(days()).toHaveLength(2);
  });

  it('says an empty day is empty, and goes to the day before — never past today', async () => {
    api.onGet(/\/journal\/\d{4}-\d{2}-\d{2}$/).reply(200, { ...DAY, weather: null, badWeatherDay: false, badWeatherReason: null, entries: [], closedAt: null, closedByLabel: null });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(new Date());
    const onDay = await open(today);
    expect(await screen.findByText('Aucune note ce jour-là.')).toBeTruthy();
    expect(screen.getByText(/non renseignée/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Jour d’après'));
    expect(onDay).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Jour d’avant'));
    expect(onDay).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
    expect(onDay.mock.calls[0][0] < today).toBe(true);
  });

  it('keeps the page read online, and shows it offline with the time it was read — without photos nor weather', async () => {
    const today = siteToday();
    api.onGet(/\/worksites\/00000000-0000-4000-8000-0000000007a7\/journal\//).replyOnce(200, { ...DAY, date: today }).onGet(/\/worksites\/00000000-0000-4000-8000-0000000007a7\/journal\//).networkError();
    await open(today);
    await screen.findByText('Tardive');
    await waitFor(async () => expect(await readDay('u1', '00000000-0000-4000-8000-0000000007a7', today)).not.toBeNull());
    await screen.unmount();

    goOffline();
    await open(today);
    expect(await screen.findByText(/^Hors réseau : page lue à \d\d:\d\d, sans les photos ni la météo\.$/)).toBeTruthy();
    expect(screen.getByText('Couche de base, 120 m.')).toBeTruthy();
    expect(screen.getByText('Journée close')).toBeTruthy();
    expect(screen.queryByText(/Météo/)).toBeNull();
    expect(screen.queryByLabelText('Photo 1')).toBeNull();
    expect(screen.queryByText('La page n’a pas pu être lue. Vérifiez le réseau.')).toBeNull();
  });

  it('shows the kept page when the server is down, as without network', async () => {
    await keepDay('u1', '00000000-0000-4000-8000-0000000007a7', DAY);
    api.onGet(/\/journal\/2026-12-05$/).reply(503, {});
    await open();
    expect(await screen.findByText(/^Hors réseau : page lue à/)).toBeTruthy();
    expect(screen.getByText('Couche de base, 120 m.')).toBeTruthy();
  });

  it.each([403, 404])('never shows the kept page once the API refuses it (%i) — and takes it off the phone', async (status) => {
    await keepDay('u1', '00000000-0000-4000-8000-0000000007a7', DAY);
    api.onGet(/\/journal\/2026-12-05$/).reply(status, {});
    // Its removal held back: what is shown never depends on it having gone first.
    const removed = jest.spyOn(AsyncStorage, 'removeItem').mockResolvedValue();
    await open();
    expect(await screen.findByText('La page n’a pas pu être lue. Vérifiez le réseau.')).toBeTruthy();
    await waitFor(() => expect(removed).toHaveBeenCalledWith('chantia.device.u1.journal.day.00000000-0000-4000-8000-0000000007a7'));
    await new Promise((done) => setTimeout(done, 50));
    expect(screen.queryByText('Couche de base, 120 m.')).toBeNull();
    expect(screen.queryByText(/^Hors réseau/)).toBeNull();
    removed.mockRestore();
  });

  it('keeps today’s page only: the day before, read, never takes its place', async () => {
    const today = siteToday();
    await keepDay('u1', '00000000-0000-4000-8000-0000000007a7', { ...DAY, date: today });
    api.onGet(/\/worksites\/00000000-0000-4000-8000-0000000007a7\/journal\/2026-12-05$/).reply(200, { ...DAY, closedAt: null, closedByLabel: null });
    await open('2026-12-05');
    await screen.findByText('Tardive');
    await new Promise((done) => setTimeout(done, 50));
    expect((await readDay('u1', '00000000-0000-4000-8000-0000000007a7', today))?.day.closedAt).toBe(DAY.closedAt);
    expect(await readDay('u1', '00000000-0000-4000-8000-0000000007a7', '2026-12-05')).toBeNull();
  });

  it('reads the page again for fresh photo links once per day shown — another day starts afresh', async () => {
    api.onGet(/\/worksites\/00000000-0000-4000-8000-0000000007a7\/journal\/2026-12-0\d$/).reply((config) => [200, { ...DAY, date: config.url!.slice(-10) }]);
    await walk('2026-12-05');
    await fireEvent(await screen.findByLabelText('Photo 1'), 'error', { nativeEvent: { error: 'gone' } });
    await waitFor(() => expect(days()).toHaveLength(2));
    await fireEvent.press(screen.getByText('Jour d’avant'));
    await waitFor(() => expect(days()).toHaveLength(3));
    await fireEvent(await screen.findByLabelText('Photo 1'), 'error', { nativeEvent: { error: 'gone' } });
    await waitFor(() => expect(days()).toHaveLength(4));
    expect(days().at(-1)).toMatch(/2026-12-04$/);
  });

  it('says on which day the kept page was read, when it was not today', async () => {
    const yesterday = new Date(Date.now() - 86_400_000);
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(yesterday);
    await keep('u1', 'journal.day.00000000-0000-4000-8000-0000000007a7', keptOf({ ...DAY, date }), yesterday.getTime());
    goOffline();
    await open(date);
    expect(await screen.findByText(/^Hors réseau : page lue le .+ à \d\d:\d\d, sans les photos ni la météo\.$/)).toBeTruthy();
  });

  it('says so when the page could not be read', async () => {
    api.onGet(/\/journal\/2026-12-05$/).reply(500, {});
    await open();
    expect(await screen.findByText('La page n’a pas pu être lue. Vérifiez le réseau.')).toBeTruthy();
  });

  it('speaks Arabic, the shared labels included', async () => {
    api.onGet(/\/worksites\/00000000-0000-4000-8000-0000000007a7\/journal\/2026-12-05$/).reply(200, DAY);
    await open('2026-12-05', jest.fn(), 'ar');
    expect(await screen.findByText('مسحوبة')).toBeTruthy();
    expect(screen.getByText('حادث')).toBeTruthy();
    expect(screen.getByText('3 ماكينات مخصّصين')).toBeTruthy();
  });
});

describe('the weather and the withdrawals, on an open day', () => {
  const OPEN: IJournalDay = {
    ...DAY,
    weather: null,
    badWeatherDay: false,
    badWeatherReason: null,
    closedAt: null,
    closedByLabel: null,
    entries: [entry({ id: 'mine', authorId: 'u1', authorLabel: 'Amel B.', text: 'Bordures posées.' }), entry({ id: 'theirs', text: 'Note de Karim.' })],
  };
  const DAY_URL = /\/worksites\/00000000-0000-4000-8000-0000000007a7\/journal\/2026-12-05$/;
  const WEATHER_URL = /\/worksites\/00000000-0000-4000-8000-0000000007a7\/journal\/2026-12-05\/weather$/;
  const as = (permissions: Permission[]) =>
    api.onGet(`${BASE}/me/access`).reply(200, { accesses: [{ profileId: 'p1', profileName: 'Profil', permissions, allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] }] });
  const WRITER = [Permission.WORKSITE_READ, Permission.JOURNAL_READ, Permission.JOURNAL_WRITE];
  const puts = () => api.history.put.map((request) => JSON.parse(request.data));
  const withdrawals = () => api.history.post.filter((request) => /\/withdraw$/.test(request.url ?? ''));

  it('sets the day’s weather against the version read — a day lost to bad weather only with a reason that says something', async () => {
    as(WRITER);
    api.onGet(DAY_URL).reply(200, OPEN);
    api.onPut(WEATHER_URL).reply(200, { ...OPEN, weather: JournalWeather.STORM, badWeatherDay: true, badWeatherReason: 'Vent trop fort pour la grue', version: 2 });
    await open();
    await fireEvent.press(await screen.findByText('Orage'));
    await fireEvent.press(screen.getByText('Journée d’intempérie'));
    // No reason, or one that says nothing: not sent.
    await fireEvent.press(screen.getByText('Enregistrer la météo'));
    await fireEvent.changeText(screen.getByLabelText('Pourquoi la journée est perdue'), ' … ');
    await fireEvent.press(screen.getByText('Enregistrer la météo'));
    expect(puts()).toEqual([]);

    await fireEvent.changeText(screen.getByLabelText('Pourquoi la journée est perdue'), ' Vent trop fort pour la grue ');
    await fireEvent.press(screen.getByText('Enregistrer la météo'));
    expect(await screen.findByText('Météo enregistrée.')).toBeTruthy();
    expect(puts()).toEqual([{ weather: 'storm', badWeatherDay: true, badWeatherReason: 'Vent trop fort pour la grue', version: 1 }]);
    expect(screen.getByText(/Météo : Orage/)).toBeTruthy();
  });

  it('overwrites nothing when the weather changed meanwhile: says so, and reads the page again', async () => {
    as(WRITER);
    api.onGet(DAY_URL).replyOnce(200, OPEN).onGet(DAY_URL).reply(200, { ...OPEN, weather: JournalWeather.RAIN, version: 2 });
    api.onPut(WEATHER_URL).reply(409, { message: 'changed', errors: [{ field: 'version', code: 'journal.errors.weatherChanged', message: 'changed' }] });
    await open();
    await fireEvent.press(await screen.findByText('Orage'));
    await fireEvent.press(screen.getByText('Enregistrer la météo'));
    expect(await screen.findByText('La météo a été changée entre-temps : la page est relue, vérifiez avant d’enregistrer.')).toBeTruthy();
    expect(await screen.findByText(/Météo : Pluie/)).toBeTruthy();
    expect(days()).toHaveLength(2);

    // The next try starts from the page read again.
    await fireEvent.press(screen.getByText('Enregistrer la météo'));
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(puts()[1]).toMatchObject({ weather: 'rain', version: 2 });
  });

  it('withdraws one’s own note with a reason — not another’s without journal:close — and reads the page again', async () => {
    as(WRITER);
    api.onGet(DAY_URL).replyOnce(200, OPEN).onGet(DAY_URL).reply(200, { ...OPEN, entries: [{ ...OPEN.entries[0], withdrawnAt: '2026-12-05T11:00:00.000Z', withdrawnByLabel: 'Amel B.', withdrawnReason: 'Doublon' }, OPEN.entries[1]] });
    api.onPost(/\/journal-entries\/mine\/withdraw$/).reply(200, OPEN.entries[0]);
    await open();
    expect(await screen.findAllByText('Retirer la note')).toHaveLength(1);
    await fireEvent.press(screen.getByText('Retirer la note'));
    await fireEvent.changeText(screen.getByLabelText('Motif du retrait'), '!!');
    await fireEvent.press(screen.getByText('Retirer'));
    expect(withdrawals()).toEqual([]);

    await fireEvent.changeText(screen.getByLabelText('Motif du retrait'), ' Doublon ');
    await fireEvent.press(screen.getByText('Retirer'));
    expect(await screen.findByText('Note retirée : elle reste sur la page, barrée.')).toBeTruthy();
    expect(JSON.parse(withdrawals()[0]!.data)).toEqual({ reason: 'Doublon' });
    expect(await screen.findByText('Retirée par Amel B. : Doublon')).toBeTruthy();
    expect(screen.queryByText('Retirer la note')).toBeNull();
  });

  it('takes « already withdrawn » as done — an answer lost, sent again', async () => {
    as(WRITER);
    api.onGet(DAY_URL).reply(200, OPEN);
    api.onPost(/\/journal-entries\/mine\/withdraw$/).reply(409, { message: 'done', errors: [{ field: 'id', code: 'journal.errors.alreadyWithdrawn', message: 'done' }] });
    await open();
    await fireEvent.press(await screen.findByText('Retirer la note'));
    await fireEvent.changeText(screen.getByLabelText('Motif du retrait'), 'Doublon');
    await fireEvent.press(screen.getByText('Retirer'));
    expect(await screen.findByText('Note retirée : elle reste sur la page, barrée.')).toBeTruthy();
  });

  it('a withdrawal with no answer: perhaps done, and the page read again says it is', async () => {
    as(WRITER);
    api.onGet(DAY_URL).replyOnce(200, OPEN).onGet(DAY_URL).reply(200, { ...OPEN, entries: [{ ...OPEN.entries[0], withdrawnAt: '2026-12-05T11:00:00.000Z', withdrawnByLabel: 'Amel B.', withdrawnReason: 'Doublon' }, OPEN.entries[1]] });
    api.onPost(/\/journal-entries\/mine\/withdraw$/).timeout();
    await open();
    await fireEvent.press(await screen.findByText('Retirer la note'));
    await fireEvent.changeText(screen.getByLabelText('Motif du retrait'), 'Doublon');
    await fireEvent.press(screen.getByText('Retirer'));
    expect(await screen.findByText('Pas de réponse : c’est peut-être fait. La page est relue : vérifiez avant de recommencer.')).toBeTruthy();
    expect(await screen.findByText('Retirée par Amel B. : Doublon')).toBeTruthy();
  });

  it('lets one who closes days withdraw another’s note', async () => {
    as([...WRITER, Permission.JOURNAL_CLOSE]);
    api.onGet(DAY_URL).reply(200, OPEN);
    await open();
    expect(await screen.findAllByText('Retirer la note')).toHaveLength(2);
  });

  it('offers nothing to one who only reads, on a closed day, or offline', async () => {
    as([Permission.WORKSITE_READ, Permission.JOURNAL_READ]);
    api.onGet(DAY_URL).reply(200, OPEN);
    await open();
    await screen.findByText('Bordures posées.');
    expect(screen.queryByText('Enregistrer la météo')).toBeNull();
    expect(screen.queryByText('Retirer la note')).toBeNull();
    await screen.unmount();

    as(WRITER);
    api.onGet(DAY_URL).reply(200, { ...OPEN, closedAt: '2026-12-05T16:30:00.000Z', closedByLabel: 'Amel B.' });
    await open();
    await screen.findByText('Bordures posées.');
    expect(screen.queryByText('Enregistrer la météo')).toBeNull();
    expect(screen.queryByText('Retirer la note')).toBeNull();
    await screen.unmount();

    api.onGet(DAY_URL).reply(200, OPEN);
    await open();
    expect(await screen.findByText('Enregistrer la météo')).toBeTruthy();
    goOffline();
    await act(async () => undefined);
    expect(screen.queryByText('Enregistrer la météo')).toBeNull();
    expect(screen.queryByText('Retirer la note')).toBeNull();
  });
});
