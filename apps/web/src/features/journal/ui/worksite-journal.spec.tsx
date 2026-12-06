import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JOURNAL_ERRORS, Permission } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { JournalEntryKind, JournalWeather, type IJournalDay, type IJournalDaySummary, type IJournalEntry } from '@chantia/shared';
import { WorksiteJournal } from './worksite-journal';

const nav = vi.hoisted(() => ({ date: null as string | null, push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(nav.date === null ? '' : `date=${nav.date}`),
  usePathname: () => '/journal',
  useRouter: () => ({ push: nav.push }),
}));

let held = new Set<string>();
vi.mock('@/features/auth', () => ({
  usePermission: (permission: string) => held.has(permission),
  useSession: () => ({ user: { id: 'u-1' }, sessionSignal: () => new AbortController().signal }),
}));

const WORKSITE = 'w-1';
const DAYS_URL = `/worksites/${WORKSITE}/journal`;
/** The list, whatever its span. */
const DAYS = new RegExp(`^${DAYS_URL}\\?from=\\d{4}-\\d{2}-\\d{2}&to=\\d{4}-\\d{2}-\\d{2}$`);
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
  held = new Set();
  nav.date = null;
  nav.push.mockReset();
  api = new MockAdapter(apiClient);
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  api.restore();
  cleanup();
});

describe('the worksite journal, read', () => {
  it('lists the days, empty ones included, with what each holds', async () => {
    api.onGet(DAYS).reply(200, [
      summary('2026-12-06'),
      summary('2026-12-05', { weather: JournalWeather.RAIN, badWeatherDay: true, entryCount: 3, incidentCount: 1, lateCount: 1, closedAt: '2026-12-05T17:00:00.000Z' }),
    ]);
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);

    const rows = await screen.findAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('Aucune note')).toBeTruthy();
    const busy = within(rows[1]!);
    for (const text of ['Pluie', 'Intempérie', '3 notes', '1 incident', '1 tardive', 'Journée close']) {
      expect(busy.getByText(text)).toBeTruthy();
    }
  });

  it('opens a day: its weather, its facts, its notes — withdrawn struck through, late marked, a correction naming the note it corrects', async () => {
    api.onGet(DAYS).reply(200, [summary('2026-12-05', { entryCount: 3 })]);
    api.onGet(DAY_URL).reply(200, page([
      entry({ id: 'n-1', withdrawnAt: '2026-12-05T09:00:00.000Z', withdrawnByLabel: 'Sami Trabelsi', withdrawnReason: 'Mauvais tronçon' }),
      entry({ id: 'n-2', kind: JournalEntryKind.INCIDENT, text: 'Fuite sur la conduite', correctsEntryId: 'n-1', notedAt: '2026-12-05T09:05:00.000Z', taskDropped: true, clockAdjusted: true }),
      entry({ id: 'n-3', kind: JournalEntryKind.NOTE, text: 'Reçue après la clôture', late: true, taskLabel: 'Terrassement › Déblai' }),
    ]));
    nav.date = '2026-12-05';
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);

    expect(await screen.findByText('Pluie toute la matinée')).toBeTruthy();
    expect(screen.getByText('12 présents, 2 absents, 1 non pointés')).toBeTruthy();
    expect(screen.getByText('non validé')).toBeTruthy();
    expect(screen.getByText('BL-0042')).toBeTruthy();
    expect(screen.getByText(/Close par Sami Trabelsi/)).toBeTruthy();

    expect(screen.getByText('Couche de base posée sur 200 m').className).toContain('line-through');
    expect(screen.getByText('Retirée par Sami Trabelsi : Mauvais tronçon')).toBeTruthy();
    expect(screen.getByText(/Corrige la note de .*08:45.* \(Karim Benali\)/)).toBeTruthy();
    // The note corrected says so too: no reader takes it as it stands.
    expect(screen.getByText(/Corrigée par la note de .*10:05.* \(Karim Benali\)/)).toBeTruthy();
    expect(screen.getByText('Tâche retirée du planning')).toBeTruthy();
    expect(screen.getByText('Heure du téléphone corrigée')).toBeTruthy();
    expect(screen.getByText('Tardive (après la clôture)')).toBeTruthy();
    expect(screen.getByText('Terrassement › Déblai')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Tous les jours' }));
    expect(nav.push).toHaveBeenCalledWith('/journal');
  });

  it('says an empty day as such — a page, never an error', async () => {
    api.onGet(DAYS).reply(200, [summary('2026-12-05')]);
    api.onGet(DAY_URL).reply(200, page([], { weather: null, badWeatherDay: false, badWeatherReason: null, closedAt: null, closedByLabel: null }));
    nav.date = '2026-12-05';
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);

    expect(await screen.findByText('Aucune note ce jour-là')).toBeTruthy();
    expect(screen.getByText(/non saisie/)).toBeTruthy();
  });

  it('reads the page again for fresh links when a photo no longer loads — once, never in a loop', async () => {
    api.onGet(DAYS).reply(200, [summary('2026-12-05', { entryCount: 1 })]);
    api
      .onGet(DAY_URL)
      .replyOnce(200, page([entry({ photos: [{ fileId: 'f-1', url: 'https://files.test/old', expiresAt: FAR }] })]))
      .onGet(DAY_URL)
      .reply(200, page([entry({ photos: [{ fileId: 'f-1', url: 'https://files.test/new', expiresAt: FAR }] })]));
    nav.date = '2026-12-05';
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);

    fireEvent.error(await screen.findByAltText('Photo 1'));
    await waitFor(() => expect(screen.getByAltText('Photo 1').getAttribute('src')).toBe('https://files.test/new'));
    // The fresh link fails too: nothing more is asked.
    fireEvent.error(screen.getByAltText('Photo 1'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.history.get.filter((request) => request.url === DAY_URL)).toHaveLength(2);
  });

  it('says when the journal cannot be read', async () => {
    api.onGet(DAYS).reply(500, {});
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    expect(await screen.findByText('Le journal n’a pas pu être lu. Réessayez.')).toBeTruthy();
  });

  it('offers the note form only to one who writes on this worksite', async () => {
    api.onGet(DAYS).reply(200, [summary('2026-12-05')]);
    api.onGet(DAY_URL).reply(200, page([]));
    nav.date = '2026-12-05';
    const view = renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    await screen.findByText('Aucune note ce jour-là');
    expect(screen.queryByText('Ajouter une note')).toBeNull();
    view.unmount();

    held = new Set([Permission.JOURNAL_WRITE]);
    nav.date = '2026-12-05';
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    expect(await screen.findByText('Ajouter une note')).toBeTruthy();
    // The day shown is closed: the note will be late, and the form says so.
    expect(screen.getByText('Journée close : votre note sera ajoutée comme tardive.')).toBeTruthy();
  });

  it('lets the author withdraw a note before the closing, with a reason — and one who closes days withdraw another’s', async () => {
    const open = page([entry({ id: 'mine', authorId: 'u-1', text: 'La mienne' }), entry({ id: 'theirs', authorId: 'u-2', text: 'La sienne' })], { closedAt: null, closedByLabel: null });
    api.onGet(DAYS).reply(200, [summary('2026-12-05')]);
    api.onGet(DAY_URL).reply(200, open);
    api.onPost('/journal-entries/mine/withdraw').reply(200, entry({ id: 'mine' }));
    held = new Set([Permission.JOURNAL_WRITE]);
    nav.date = '2026-12-05';
    const view = renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    await screen.findByText('La mienne');
    // Its own note only.
    expect(screen.getAllByRole('button', { name: 'Retirer' })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Retirer' }));
    const confirm = screen.getByRole('button', { name: 'Retirer la note' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Motif'), { target: { value: 'Mauvais tronçon' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    expect(JSON.parse(api.history.post[0]!.data as string)).toEqual({ reason: 'Mauvais tronçon' });
    // Read again: the page shows the note struck through, as the API says.
    await waitFor(() => expect(api.history.get.filter((request) => request.url === DAY_URL).length).toBeGreaterThan(1));
    view.unmount();

    held = new Set([Permission.JOURNAL_WRITE, Permission.JOURNAL_CLOSE]);
    nav.date = '2026-12-05';
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    await screen.findByText('La sienne');
    expect(screen.getAllByRole('button', { name: 'Retirer' })).toHaveLength(2);
  });

  it('withdraws nothing on a closed day — it is corrected by a new note, which cites it', async () => {
    api.onGet(DAYS).reply(200, [summary('2026-12-05')]);
    api.onGet(DAY_URL).reply(200, page([entry({ id: 'n-1', authorId: 'u-1' })]));
    api.onPost(`${DAY_URL}/entries`).reply(201, entry({ id: 'n-2', correctsEntryId: 'n-1' }));
    held = new Set([Permission.JOURNAL_WRITE, Permission.JOURNAL_CLOSE]);
    nav.date = '2026-12-05';
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    await screen.findByText('Couche de base posée sur 200 m');
    expect(screen.queryByRole('button', { name: 'Retirer' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Corriger' }));
    expect(screen.getByText('Corriger une note')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Type de note'), { target: { value: JournalEntryKind.NOTE } });
    fireEvent.change(screen.getByLabelText('Texte'), { target: { value: 'Couche de base posée sur 180 m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la note' }));
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    expect(JSON.parse(api.history.post[0]!.data as string)).toMatchObject({ correctsEntryId: 'n-1', text: 'Couche de base posée sur 180 m' });
  });

  it('says a withdrawal refused because the day was closed meanwhile', async () => {
    api.onGet(DAYS).reply(200, [summary('2026-12-05')]);
    api.onGet(DAY_URL).reply(200, page([entry({ id: 'n-1', authorId: 'u-1' })], { closedAt: null, closedByLabel: null }));
    api.onPost('/journal-entries/n-1/withdraw').reply(409, { statusCode: 409, message: 'x', errors: [{ field: 'id', code: JOURNAL_ERRORS.dayClosed, message: 'x' }] });
    held = new Set([Permission.JOURNAL_WRITE]);
    nav.date = '2026-12-05';
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Retirer' }));
    fireEvent.change(screen.getByLabelText('Motif'), { target: { value: 'Erreur' } });
    fireEvent.click(screen.getByRole('button', { name: 'Retirer la note' }));
    expect(await screen.findByText('La journée a été close entre-temps : corrigez par une nouvelle note.')).toBeTruthy();
  });

  it('takes « already withdrawn » after an answer lost as done: the box closes, no failure said, the page read again', async () => {
    api.onGet(DAYS).reply(200, [summary('2026-12-05')]);
    api.onGet(DAY_URL).reply(200, page([entry({ id: 'n-1', authorId: 'u-1' })], { closedAt: null, closedByLabel: null }));
    api
      .onPost('/journal-entries/n-1/withdraw')
      .networkErrorOnce()
      .onPost('/journal-entries/n-1/withdraw')
      .reply(409, { statusCode: 409, message: 'x', errors: [{ field: 'id', code: JOURNAL_ERRORS.alreadyWithdrawn, message: 'x' }] });
    held = new Set([Permission.JOURNAL_WRITE]);
    nav.date = '2026-12-05';
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Retirer' }));
    fireEvent.change(screen.getByLabelText('Motif'), { target: { value: 'Erreur' } });
    fireEvent.click(screen.getByRole('button', { name: 'Retirer la note' }));
    // The answer lost: said, and sent again.
    expect(await screen.findByText('Le retrait a échoué. Réessayez.')).toBeTruthy();
    const reads = api.history.get.filter((request) => request.url === DAY_URL).length;
    fireEvent.click(screen.getByRole('button', { name: 'Retirer la note' }));

    await waitFor(() => expect(screen.queryByLabelText('Motif')).toBeNull());
    expect(screen.queryByText('Cette note a déjà été retirée.')).toBeNull();
    await waitFor(() => expect(api.history.get.filter((request) => request.url === DAY_URL).length).toBeGreaterThan(reads));
  });

  it('opens a day by its address — and a day that is not one, or still to come, shows the list', async () => {
    api.onGet(DAYS).reply(200, [summary('2026-12-05', { entryCount: 1 })]);
    for (const asked of ['2026-02-30', '2026-13-45', 'demain', '2999-01-01']) {
      nav.date = asked;
      const view = renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
      expect(await screen.findByText('1 note')).toBeTruthy();
      expect(api.history.get.some((request) => request.url?.startsWith(`${DAYS_URL}/`))).toBe(false);
      view.unmount();
    }
  });

  it('puts the day opened in the address, and « today » too', async () => {
    api.onGet(DAYS).reply(200, [summary('2026-12-05')]);
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    fireEvent.click(await screen.findByRole('button', { name: /samedi/ }));
    expect(nav.push).toHaveBeenLastCalledWith('/journal?date=2026-12-05');
    fireEvent.click(screen.getByRole('button', { name: 'Aujourd’hui' }));
    expect(nav.push).toHaveBeenLastCalledWith(expect.stringMatching(/^\/journal\?date=\d{4}-\d{2}-\d{2}$/));
  });

  it('goes back 31 days at a time, as far as one likes, and forward again up to today', async () => {
    api.onGet(DAYS).reply(200, [summary('2026-12-05')]);
    renderWithProviders(<WorksiteJournal worksiteId={WORKSITE} />);
    await screen.findByRole('button', { name: /samedi/ });
    expect(screen.queryByRole('button', { name: 'Jours suivants' })).toBeNull();
    const spans = () => api.history.get.filter((request) => DAYS.test(request.url ?? '')).map((request) => new URL(request.url!, 'http://x').searchParams);

    const shown = () => screen.getByText(/^Du /).textContent;
    const first0 = shown();
    fireEvent.click(screen.getByRole('button', { name: 'Jours précédents' }));
    await waitFor(() => expect(shown()).not.toBe(first0));
    const back1 = shown();
    fireEvent.click(screen.getByRole('button', { name: 'Jours précédents' }));
    await waitFor(() => expect(spans()).toHaveLength(3));
    const [first, second, third] = spans();
    // Each span 31 days, the next ending the day before the last began.
    for (const span of [first!, second!, third!]) {
      expect((Date.parse(span.get('to')!) - Date.parse(span.get('from')!)) / 86_400_000).toBe(30);
    }
    expect(Date.parse(first!.get('from')!) - Date.parse(second!.get('to')!)).toBe(86_400_000);
    expect(Date.parse(second!.get('from')!) - Date.parse(third!.get('to')!)).toBe(86_400_000);

    // Forward again: the span before, then today's — never past it.
    fireEvent.click(await screen.findByRole('button', { name: 'Jours suivants' }));
    await waitFor(() => expect(shown()).toBe(back1));
    fireEvent.click(screen.getByRole('button', { name: 'Jours suivants' }));
    await waitFor(() => expect(shown()).toBe(first0));
    expect(screen.queryByRole('button', { name: 'Jours suivants' })).toBeNull();
  });
});
