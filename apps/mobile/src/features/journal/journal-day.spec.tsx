import AsyncStorage from '@react-native-async-storage/async-storage';
import { JournalEntryKind, JournalWeather, type IJournalDay, type IJournalEntry } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { goOffline, goOnline } from '@/test/network';
import { readDay } from './offline/kept-day';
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
  notedAt: '2026-12-05T08:10:00Z',
  clockAdjusted: false,
  receivedAt: '2026-12-05T08:10:05Z',
  late: false,
  withdrawnAt: null,
  withdrawnByLabel: null,
  withdrawnReason: null,
  ...more,
});
const DAY: IJournalDay = {
  worksiteId: 'rn7',
  date: '2026-12-05',
  version: 1,
  weather: JournalWeather.RAIN,
  badWeatherDay: true,
  badWeatherReason: 'Pluie toute la matinée',
  facts: { present: 12, absent: 2, notRecorded: 1, attendanceValidated: true, equipment: 3, deliveries: [{ id: 'd1', reference: 'BL-204' }] },
  entries: [
    entry({}),
    entry({ id: 'e2', kind: JournalEntryKind.INCIDENT, text: 'Canalisation touchée.', notedAt: '2026-12-05T09:00:00Z', withdrawnAt: '2026-12-05T10:00:00Z', withdrawnByLabel: 'Amel B.', withdrawnReason: 'Doublon' }),
    entry({ id: 'e3', text: 'Plutôt 110 m.', correctsEntryId: 'e1', late: true, clockAdjusted: true, notedAt: '2026-12-05T17:00:00Z', photos: [{ fileId: 'f1', url: 'https://files.test/f1?sig=1', expiresAt: '2026-12-05T18:00:00Z' }] }),
  ],
  closedAt: '2026-12-05T16:30:00Z',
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
  api.onGet(`${BASE}/me/access`).reply(200, { accesses: [] });
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

const days = () => api.history.get.filter((request) => /\/journal\/\d{4}-\d{2}-\d{2}$/.test(request.url ?? '')).map((request) => request.url);

async function open(date = '2026-12-05', onDay = jest.fn(), locale: string | null = null) {
  await render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          <JournalDay worksiteId="rn7" date={date} onDay={onDay} />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  return onDay;
}

describe('a day’s page of the journal', () => {
  it('shows its weather, what the app knows of it, and its notes — withdrawn, corrected, late, as such', async () => {
    api.onGet(/\/worksites\/rn7\/journal\/2026-12-05$/).reply(200, DAY);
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
    expect(screen.getByText('Tardive')).toBeTruthy();
    expect(screen.getByText('Heure du téléphone corrigée par le serveur')).toBeTruthy();
    expect(screen.getByLabelText('Photo 1')).toBeTruthy();
  });

  it('reads the page again for fresh photo links when one no longer loads — once, never in a loop', async () => {
    api.onGet(/\/worksites\/rn7\/journal\/2026-12-05$/).reply(200, DAY);
    await open();
    const photo = await screen.findByLabelText('Photo 1');
    await fireEvent(photo, 'error');
    await waitFor(() => expect(days()).toHaveLength(2));
    await fireEvent(await screen.findByLabelText('Photo 1'), 'error');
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
    api.onGet(/\/worksites\/rn7\/journal\/2026-12-05$/).replyOnce(200, DAY).onGet(/\/worksites\/rn7\/journal\/2026-12-05$/).networkError();
    await open();
    await screen.findByText('Tardive');
    await waitFor(async () => expect(await readDay('u1', 'rn7', '2026-12-05')).not.toBeNull());
    await screen.unmount();

    goOffline();
    await open();
    expect(await screen.findByText(/^Hors réseau : page lue à \d\d:\d\d, sans les photos ni la météo\.$/)).toBeTruthy();
    expect(screen.getByText('Couche de base, 120 m.')).toBeTruthy();
    expect(screen.getByText('Journée close')).toBeTruthy();
    expect(screen.queryByText(/Météo/)).toBeNull();
    expect(screen.queryByLabelText('Photo 1')).toBeNull();
    expect(screen.queryByText('La page n’a pas pu être lue. Vérifiez le réseau.')).toBeNull();
  });

  it('says so when the page could not be read', async () => {
    api.onGet(/\/journal\/2026-12-05$/).reply(500, {});
    await open();
    expect(await screen.findByText('La page n’a pas pu être lue. Vérifiez le réseau.')).toBeTruthy();
  });

  it('speaks Arabic, the shared labels included', async () => {
    api.onGet(/\/worksites\/rn7\/journal\/2026-12-05$/).reply(200, DAY);
    await open('2026-12-05', jest.fn(), 'ar');
    expect(await screen.findByText('مسحوبة')).toBeTruthy();
    expect(screen.getByText('حادث')).toBeTruthy();
    expect(screen.getByText('3 آلات مخصّصة')).toBeTruthy();
  });
});
