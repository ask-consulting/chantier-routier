import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { JournalEntryKind, JournalWeather, type IJournalDay, type IJournalDaySummary, type IJournalEntry } from '@chantia/shared';
import { WorksiteJournal } from './worksite-journal';

let writes = false;
vi.mock('@/features/auth', () => ({
  usePermission: () => writes,
  useSession: () => ({ sessionSignal: () => new AbortController().signal }),
}));

const WORKSITE = 'w-1';
const DAYS_URL = `/worksites/${WORKSITE}/journal`;
const DAY_URL = `${DAYS_URL}/2026-12-05`;

const summary = (date: string, over: Partial<IJournalDaySummary> = {}): IJournalDaySummary => ({
  date,
  weather: null,
  badWeatherDay: false,
  entryCount: 0,
  incidentCount: 0,
  lateCount: 0,
  closedAt: null,
  ...over,
});

const entry = (over: Partial<IJournalEntry>): IJournalEntry => ({
  id: 'n-1',
  date: '2026-12-05',
  kind: JournalEntryKind.WORK_DONE,
  text: 'Couche de base posée sur 200 m',
  taskId: null,
  taskLabel: null,
  taskDropped: false,
  photos: [],
  correctsEntryId: null,
  authorId: 'u-1',
  authorLabel: 'Karim Benali',
  notedAt: '2026-12-05T07:45:00.000Z',
  clockAdjusted: false,
  receivedAt: '2026-12-05T07:46:00.000Z',
  late: false,
  withdrawnAt: null,
  withdrawnByLabel: null,
  withdrawnReason: null,
  ...over,
});

const FAR = '2099-01-01T00:00:00.000Z';
const page = (entries: IJournalEntry[], over: Partial<IJournalDay> = {}): IJournalDay => ({
  worksiteId: WORKSITE,
  date: '2026-12-05',
  version: 1,
  weather: JournalWeather.RAIN,
  badWeatherDay: true,
  badWeatherReason: 'Pluie toute la matinée',
  facts: { present: 12, absent: 2, notRecorded: 1, attendanceValidated: false, equipment: 3, deliveries: [{ id: 'd-1', reference: 'BL-0042' }] },
  entries,
  closedAt: '2026-12-05T17:00:00.000Z',
  closedByLabel: 'Sami Trabelsi',
  ...over,
});

let api: MockAdapter;
beforeEach(() => {
  writes = false;
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  cleanup();
});

describe('the worksite journal, read', () => {
  it('lists the days, empty ones included, with what each holds', async () => {
    api.onGet(DAYS_URL).reply(200, [
      summary('2026-12-06'),
      summary('2026-12-05', { weather: JournalWeather.RAIN, badWeatherDay: true, entryCount: 3, incidentCount: 1, lateCount: 1, closedAt: '2026-12-05T17:00:00.000Z' }),
    ]);
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);

    const rows = await screen.findAllByRole('button');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('Aucune note')).toBeTruthy();
    const busy = within(rows[1]!);
    for (const text of ['Pluie', 'Intempérie', '3 notes', '1 incident', '1 tardive', 'Journée close']) {
      expect(busy.getByText(text)).toBeTruthy();
    }
  });

  it('opens a day: its weather, its facts, its notes — withdrawn struck through, late marked, a correction naming the note it corrects', async () => {
    api.onGet(DAYS_URL).reply(200, [summary('2026-12-05', { entryCount: 3 })]);
    api.onGet(DAY_URL).reply(200, page([
      entry({ id: 'n-1', withdrawnAt: '2026-12-05T09:00:00.000Z', withdrawnByLabel: 'Sami Trabelsi', withdrawnReason: 'Mauvais tronçon' }),
      entry({ id: 'n-2', kind: JournalEntryKind.INCIDENT, text: 'Fuite sur la conduite', correctsEntryId: 'n-1', notedAt: '2026-12-05T09:05:00.000Z', taskDropped: true, clockAdjusted: true }),
      entry({ id: 'n-3', kind: JournalEntryKind.NOTE, text: 'Reçue après la clôture', late: true, taskLabel: 'Terrassement › Déblai' }),
    ]));
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    fireEvent.click(await screen.findByRole('button'));

    expect(await screen.findByText('Pluie toute la matinée')).toBeTruthy();
    expect(screen.getByText('12 présents, 2 absents, 1 non pointés')).toBeTruthy();
    expect(screen.getByText('non validé')).toBeTruthy();
    expect(screen.getByText('BL-0042')).toBeTruthy();
    expect(screen.getByText(/Close par Sami Trabelsi/)).toBeTruthy();

    expect(screen.getByText('Couche de base posée sur 200 m').className).toContain('line-through');
    expect(screen.getByText('Retirée par Sami Trabelsi : Mauvais tronçon')).toBeTruthy();
    expect(screen.getByText(/Corrige la note de .*08:45.* \(Karim Benali\)/)).toBeTruthy();
    expect(screen.getByText('Tâche retirée du planning')).toBeTruthy();
    expect(screen.getByText('Heure du téléphone corrigée')).toBeTruthy();
    expect(screen.getByText('Tardive (après la clôture)')).toBeTruthy();
    expect(screen.getByText('Terrassement › Déblai')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Tous les jours' }));
    expect(await screen.findByText('3 notes')).toBeTruthy();
  });

  it('says an empty day as such — a page, never an error', async () => {
    api.onGet(DAYS_URL).reply(200, [summary('2026-12-05')]);
    api.onGet(DAY_URL).reply(200, page([], { weather: null, badWeatherDay: false, badWeatherReason: null, closedAt: null, closedByLabel: null }));
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    fireEvent.click(await screen.findByRole('button'));

    expect(await screen.findByText('Aucune note ce jour-là')).toBeTruthy();
    expect(screen.getByText(/non saisie/)).toBeTruthy();
  });

  it('reads the page again for fresh links when a photo no longer loads — once, never in a loop', async () => {
    api.onGet(DAYS_URL).reply(200, [summary('2026-12-05', { entryCount: 1 })]);
    api
      .onGet(DAY_URL)
      .replyOnce(200, page([entry({ photos: [{ fileId: 'f-1', url: 'https://files.test/old', expiresAt: FAR }] })]))
      .onGet(DAY_URL)
      .reply(200, page([entry({ photos: [{ fileId: 'f-1', url: 'https://files.test/new', expiresAt: FAR }] })]));
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    fireEvent.click(await screen.findByRole('button'));

    fireEvent.error(await screen.findByAltText('Photo 1'));
    await waitFor(() => expect(screen.getByAltText('Photo 1').getAttribute('src')).toBe('https://files.test/new'));
    // The fresh link fails too: nothing more is asked.
    fireEvent.error(screen.getByAltText('Photo 1'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.history.get.filter((request) => request.url === DAY_URL)).toHaveLength(2);
  });

  it('says when the journal cannot be read', async () => {
    api.onGet(DAYS_URL).reply(500, {});
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    expect(await screen.findByText('Le journal n’a pas pu être lu. Réessayez.')).toBeTruthy();
  });

  it('offers the note form only to one who writes on this worksite', async () => {
    api.onGet(DAYS_URL).reply(200, [summary('2026-12-05')]);
    api.onGet(DAY_URL).reply(200, page([]));
    const view = renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    fireEvent.click(await screen.findByRole('button'));
    await screen.findByText('Aucune note ce jour-là');
    expect(screen.queryByText('Ajouter une note')).toBeNull();
    view.unmount();

    writes = true;
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    fireEvent.click(await screen.findByRole('button'));
    expect(await screen.findByText('Ajouter une note')).toBeTruthy();
    // The day shown is closed: the note will be late, and the form says so.
    expect(screen.getByText('Journée close : votre note sera ajoutée comme tardive.')).toBeTruthy();
  });
});
