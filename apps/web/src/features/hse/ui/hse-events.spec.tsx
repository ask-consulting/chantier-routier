import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HseEventKind, HseSeverity, siteToday, type IHseEvent, type IHseTeamMember } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';

/** The rights held, on this worksite only: another one's open nothing here. */
const rights = vi.hoisted(() => ({ held: new Set<string>() }));
vi.mock('@/features/auth', () => ({
  usePermission: (permission: string, worksiteId?: string) => worksiteId === 'ws-1' && rights.held.has(permission),
}));
import { HseEvents } from './hse-events';

const URL = '/worksites/ws-1/hse-events';
const TEAM = [
  { workerId: 'w-1', name: 'Karim Benali' },
  { workerId: 'w-2', name: 'Sami Trabelsi' },
];
const event = (over: Partial<IHseEvent> = {}): IHseEvent => ({
  id: 'e-1',
  worksiteId: 'ws-1',
  kind: HseEventKind.ACCIDENT,
  occurredAt: '2026-12-10T08:30:00.000Z',
  taskId: null,
  place: 'PK 2+300',
  description: 'Chute depuis le marchepied du camion.',
  victims: null,
  severity: null,
  immediateActions: null,
  photos: null,
  photoCount: 3,
  reportedByLabel: 'Sami G.',
  reportedAt: '2026-12-10T09:00:00.000Z',
  cancelled: null,
  closing: null,
  corrections: [{ at: '2026-12-10T11:00:00.000Z', byLabel: 'Amel B.', reason: null }],
  actions: [],
  state: 'open',
  updatedAt: '2026-12-10T11:00:00.000Z',
  ...over,
});

let api: MockAdapter;
beforeEach(() => {
  rights.held = new Set();
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  cleanup();
});

/** The report's team, from its own route (`…/hse-events/team`) — `null`: that read fails. */
const TEAM_URL = new RegExp(`^${URL}/team\\?date=\\d{4}-\\d{2}-\\d{2}$`);
const show = (team: IHseTeamMember[] | null = TEAM) => {
  if (team === null) {
    api.onGet(TEAM_URL).reply(500);
  } else {
    api.onGet(TEAM_URL).reply(200, team);
  }
  return renderWithProviders(<HseEvents worksiteId="ws-1" />);
};
const open = async (when = /PK 2\+300/) => fireEvent.click(await screen.findByRole('button', { name: when }));
const posted = () => api.history.post.map((call) => JSON.parse(call.data as string) as Record<string, unknown>);

describe('hse:read taken back while the list is open, hse:report kept', () => {
  it('nothing read under it stays: neither on the screen while the own list loads, nor in memory', async () => {
    rights.held = new Set(['hse:read', 'hse:report']);
    const mine = event({ id: 'e-1', photoCount: 1 });
    const whole = [
      event({ id: 'e-1', photoCount: 1, photos: [{ id: 'f-1' }], victims: [{ workerId: 'w-1', name: 'Karim Benali' }], severity: HseSeverity.LOST_TIME }),
      event({ id: 'e-2', place: 'PK 9+000' }),
    ];
    api.onGet(URL).replyOnce(200, whole);
    const view = show();
    await open();
    expect(screen.getByText('Karim Benali')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Photo 1' })).toBeTruthy();

    // The own list is on its way: held back, to look at the screen meanwhile.
    let answer!: () => void;
    api.onGet(URL).reply(() => new Promise((resolve) => (answer = () => resolve([200, [mine]]))));
    rights.held = new Set(['hse:report']);
    view.rerender(<HseEvents worksiteId="ws-1" />);
    expect(screen.queryByText('Karim Benali')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Photo 1' })).toBeNull();
    expect(screen.queryByText('Arrêt de travail')).toBeNull();
    expect(screen.queryByRole('button', { name: /PK 9\+000/ })).toBeNull();
    expect(JSON.stringify(view.queryClient.getQueryCache().getAll().map((query) => query.state.data ?? null))).not.toContain('Karim');

    await waitFor(() => expect(answer).toBeTypeOf('function'));
    answer();
    expect(await screen.findByRole('button', { name: /PK 2\+300/ })).toBeTruthy();
    expect(screen.getByText('1 photo')).toBeTruthy();
  });

  it('hse:report alone from the start: the own list is read, once, and stays', async () => {
    rights.held = new Set(['hse:report']);
    api.onGet(URL).reply(200, [event()]);
    show();
    expect(await screen.findByRole('button', { name: /PK 2\+300/ })).toBeTruthy();
    expect(api.history.get.filter((call) => call.url === URL)).toHaveLength(1);
  });
});

describe('the photos of a report (HSE-3), under hse:read only', () => {
  const PHOTO = `${URL}/e-1/photos/f-2`;
  const withPhotos = () => {
    rights.held = new Set(['hse:read']);
    api.onGet(URL).reply(200, [event({ photos: [{ id: 'f-1' }, { id: 'f-2' }], photoCount: 2 })]);
  };

  it('asks for a link on the click only, then offers it to open in a new tab', async () => {
    withPhotos();
    const link = { id: 'f-2', url: 'https://store.test/f-2?sig=x', expiresAt: new Date(Date.now() + 300_000).toISOString() };
    api.onGet(PHOTO).reply(200, link);
    show();
    await open();
    expect(screen.getByRole('button', { name: 'Photo 1' })).toBeTruthy();
    expect(api.history.get.filter((call) => call.url?.includes('/photos/'))).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Photo 2' }));
    const opened = await screen.findByRole('link', { name: 'Ouvrir la photo 2' });
    expect(opened.getAttribute('href')).toBe(link.url);
    expect(opened.getAttribute('target')).toBe('_blank');
    expect(opened.getAttribute('rel')).toBe('noopener noreferrer');
    expect(api.history.get.filter((call) => call.url?.includes('/photos/')).map((call) => call.url)).toEqual([PHOTO]);
    // Opened: followed as it is, then the button is back — a link dead meanwhile never stays the only way.
    opened.addEventListener('click', (click) => click.preventDefault());
    fireEvent.click(opened);
    expect(opened.isConnected).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Photo 2' }));
    expect(await screen.findByRole('link', { name: 'Ouvrir la photo 2' })).toBeTruthy();
    expect(api.history.get.filter((call) => call.url?.includes('/photos/'))).toHaveLength(2);
  });

  it('lets an expired link go: the button comes back and asks for a new one', async () => {
    withPhotos();
    show();
    await open();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      api.onGet(PHOTO).reply(200, { id: 'f-2', url: 'https://store.test/f-2', expiresAt: new Date(Date.now() + 5 * 60_000).toISOString() });
      fireEvent.click(screen.getByRole('button', { name: 'Photo 2' }));
      expect(await screen.findByRole('link', { name: 'Ouvrir la photo 2' })).toBeTruthy();
      await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));
      expect(screen.getByRole('link', { name: 'Ouvrir la photo 2' })).toBeTruthy();
      await act(() => vi.advanceTimersByTimeAsync(2 * 60_000));
      expect(screen.queryByRole('link', { name: 'Ouvrir la photo 2' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Photo 2' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('says a photo not found alike, whatever the reason (404), and offers to try again on any other failure', async () => {
    withPhotos();
    api.onGet(PHOTO).reply(404, { message: 'Not Found' });
    api.onGet(`${URL}/e-1/photos/f-1`).reply(500);
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Photo 2' }));
    expect(await screen.findByText('Photo 2 introuvable')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Photo 1' }));
    expect(await screen.findByRole('button', { name: 'Photo 1 indisponible, réessayer' })).toBeTruthy();
  });
});

describe('who sees the reports (docs/36 §5)', () => {
  it('shows nothing, and asks nothing, without hse:report nor hse:read on this worksite', async () => {
    show();
    expect(await screen.findByText('Accès refusé')).toBeTruthy();
    expect(api.history.get).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Déclarer un accident' })).toBeNull();
  });

  it('shows its author what they sent: no name, the photos counted, a correction’s day — and says the list is theirs', async () => {
    rights.held = new Set(['hse:report']);
    api.onGet(URL).reply(200, [event()]);
    show();
    expect(await screen.findByText('Vous voyez les déclarations que vous avez faites.')).toBeTruthy();
    await open();
    const detail = screen.getByText('Chute depuis le marchepied du camion.').closest('div') as HTMLElement;
    expect(within(detail).getByText('3 photos')).toBeTruthy();
    expect(within(detail).queryByText(/Blessés/)).toBeNull();
    // Counted, never opened: no photo to ask for without hse:read.
    expect(within(detail).queryByRole('button', { name: /^Photo / })).toBeNull();
    // Of a correction, the day alone: no reason drawn, not even empty.
    const correction = within(detail).getByText(/^Corrigée le .*\.$/);
    expect(correction.querySelector('bdi')).toBeNull();
    // Withheld, the severity is left out — never a guess in its place: the row says its kind and its state, nothing more.
    const row = screen.getByRole('button', { name: /PK 2\+300/ });
    expect(Array.from(row.querySelectorAll('span')).map((badge) => badge.textContent).filter((text) => text === 'Accident' || text === 'Suites en cours' || text?.startsWith('severity'))).toEqual(['Accident', 'Suites en cours']);
    expect(row.textContent).not.toMatch(/severity|Soins|médecin|Arrêt|Hospitalisation/);
  });

  it('names the hurt, the severity and why it was corrected under hse:read', async () => {
    rights.held = new Set(['hse:read']);
    api.onGet(URL).reply(200, [
      event({
        victims: [
          { workerId: 'w-1', name: 'Karim Benali' },
          { workerId: 'w-2', name: 'Sami Trabelsi' },
        ],
        severity: HseSeverity.LOST_TIME,
        photos: [{ id: 'f-1' }, { id: 'f-2' }, { id: 'f-3' }],
        corrections: [{ at: '2026-12-10T11:00:00.000Z', byLabel: 'Amel B.', reason: 'Heure corrigée' }],
        reportedByLabel: 'سامي',
        actions: [{ id: 'a-1', text: 'Baliser le PK', dueOn: null, ownerLabel: 'آمنة', doneAt: null, doneByLabel: null }],
      }),
    ]);
    show();
    await open();
    expect(screen.getByText('Arrêt de travail')).toBeTruthy();
    expect(screen.getByText('Blessés :').textContent).toBe('Blessés : Karim Benali, Sami Trabelsi');
    expect(screen.getByText('Karim Benali').tagName).toBe('BDI');
    expect(screen.getByText('Heure corrigée')).toBeTruthy();
    // Names typed in another script are isolated inside the sentence.
    expect(screen.getByText(/^Déclarée par /).textContent).toContain('\u2068سامي\u2069');
    expect(screen.getByText(/^par /).textContent).toBe('par \u2068آمنة\u2069');
    // Read only: no form without hse:report.
    expect(screen.queryByRole('button', { name: 'Déclarer un accident' })).toBeNull();
    expect(screen.queryByText('Vous voyez les déclarations que vous avez faites.')).toBeNull();
  });

  it('says a report cancelled, one without its author, and one anonymised', async () => {
    rights.held = new Set(['hse:read']);
    api.onGet(URL).reply(200, [event({ cancelled: { at: '2026-12-10T12:00:00.000Z', byLabel: null, reason: 'Doublon' }, reportedByLabel: null, description: null, place: null })]);
    show();
    await open(/Annulée/);
    expect(screen.getByText(/^Déclarée le /)).toBeTruthy();
    expect(screen.getByText('Le détail a été retiré à la fin de sa conservation.')).toBeTruthy();
    expect(screen.getByText('Doublon')).toBeTruthy();
  });

  it('an action done says by whom and when — or when alone; its text anonymised is said so, never a blank', async () => {
    rights.held = new Set(['hse:read']);
    const action = { id: 'a-1', text: 'Baliser le PK', dueOn: null, ownerLabel: null, doneAt: null, doneByLabel: null };
    api.onGet(URL).reply(200, [
      event({
        actions: [
          { ...action, doneAt: '2026-12-10T12:00:00.000Z', doneByLabel: 'سامي' },
          { ...action, id: 'a-2', text: null, doneAt: '2026-12-10T12:00:00.000Z' },
          { ...action, id: 'a-3' },
        ],
      }),
    ]);
    show();
    await open();
    expect(screen.getByText(/^faite par /).textContent).toMatch(/^faite par \u2068سامي\u2069 le /);
    expect(screen.getAllByText(/^faite le /)).toHaveLength(1);
    // An action open says nothing of being done; one anonymised, the keeping's sentence.
    expect(screen.getAllByText(/^faite /)).toHaveLength(2);
    expect(screen.getByText('Le détail a été retiré à la fin de sa conservation.')).toBeTruthy();
  });

  it('says a right taken back apart from a failure', async () => {
    rights.held = new Set(['hse:read']);
    api.onGet(URL).reply(403, { statusCode: 403, message: 'Forbidden' });
    show();
    expect(await screen.findByText('Vous n’avez plus accès aux accidents de ce chantier.')).toBeTruthy();
  });
});

describe('reporting from the web (docs/36 §2)', () => {
  beforeEach(() => {
    rights.held = new Set(['hse:report']);
    api.onGet(URL).reply(200, []);
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  const describeIt = (text: string) => fireEvent.change(screen.getByLabelText('Ce qui s’est passé'), { target: { value: text } });
  const send = () => fireEvent.click(screen.getByRole('button', { name: 'Envoyer la déclaration' }));

  it('asks who was hurt and how badly before sending an accident — nothing goes before', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Déclarer un accident' }));
    describeIt('Chute');
    send();
    expect(await screen.findByText('Choisissez qui a été touché : de 1 à 10 personnes.')).toBeTruthy();
    expect(screen.getByText('Dites la gravité.')).toBeTruthy();
    await waitFor(() => expect(api.history.post).toHaveLength(0));
  });

  it('says whose time the field is on a device set elsewhere — nothing more on one in Tunis', async () => {
    const offset = vi.spyOn(Date.prototype, 'getTimezoneOffset');
    for (const [minutes, said] of [[480, true], [-60, false]] as const) {
      offset.mockReturnValue(minutes);
      show();
      fireEvent.click(await screen.findByRole('button', { name: 'Déclarer un accident' }));
      await screen.findByLabelText('Quand');
      expect(screen.queryByText(/\d{2}:\d{2} · heure de Tunis$/) !== null).toBe(said);
      cleanup();
    }
    offset.mockRestore();
  });

  it('sends the victims picked in the team, the severity, the instant — then reads the list again', async () => {
    api.onPost(URL).reply(201, event());
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Déclarer un accident' }));
    describeIt('  Chute depuis le marchepied.  ');
    fireEvent.click(await screen.findByLabelText('\u2068Sami Trabelsi\u2069'));
    fireEvent.change(screen.getByLabelText('Gravité'), { target: { value: 'medical' } });
    send();
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    const [body] = posted();
    expect(body).toMatchObject({ kind: 'accident', description: 'Chute depuis le marchepied.', victims: ['w-2'], severity: 'medical', place: null, immediateActions: null });
    expect(body!.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Date(body!.occurredAt as string).toISOString()).toBe(body!.occurredAt);
    await waitFor(() => expect(api.history.get.length).toBeGreaterThan(1));
    // Sent: the form closes.
    expect(await screen.findByRole('button', { name: 'Déclarer un accident' })).toBeTruthy();
  });

  it('sends a near miss with no victim nor severity, and offers none to pick', async () => {
    api.onPost(URL).reply(201, event({ kind: HseEventKind.NEAR_MISS }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Déclarer un accident' }));
    fireEvent.click(screen.getByLabelText('Presqu’accident'));
    expect(screen.queryByLabelText('\u2068Karim Benali\u2069')).toBeNull();
    expect(screen.queryByLabelText('Gravité')).toBeNull();
    describeIt('Le godet est passé près du piéton.');
    send();
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    const [body] = posted();
    expect(body!.kind).toBe('near_miss');
    expect('victims' in body!).toBe(false);
    expect('severity' in body!).toBe(false);
  });

  it('keeps the requestId after a 5xx or a cut, even with the draft changed — the server may have kept the first send', async () => {
    api.onPost(URL).replyOnce(500).onPost(URL).networkErrorOnce().onPost(URL).replyOnce(201, event({ kind: HseEventKind.NEAR_MISS }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Déclarer un accident' }));
    fireEvent.click(screen.getByLabelText('Presqu’accident'));
    describeIt('Le godet est passé près du piéton.');
    send();
    expect(await screen.findByText('La déclaration n’a pas été envoyée. Réessayez.')).toBeTruthy();
    describeIt('Le godet est passé tout près du piéton.');
    send();
    await waitFor(() => expect(api.history.post).toHaveLength(2));
    await settle();
    send();
    await waitFor(() => expect(api.history.post).toHaveLength(3));
    const [first, second, third] = posted();
    expect(second!.requestId).toBe(first!.requestId);
    expect(third!.requestId).toBe(first!.requestId);
  });

  it('keeps the requestId through a cut, a 400 on the changed draft, and the send that works — a cut makes the key sticky', async () => {
    api
      .onPost(URL)
      .networkErrorOnce()
      .onPost(URL)
      .replyOnce(400, { statusCode: 400, message: 'invalid', errors: [{ field: 'description', code: 'form.errors.invalid' }] })
      .onPost(URL)
      .replyOnce(201, event({ kind: HseEventKind.NEAR_MISS }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Déclarer un accident' }));
    fireEvent.click(screen.getByLabelText('Presqu’accident'));
    describeIt('Le godet est passé près du piéton.');
    send();
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    await settle();
    describeIt('Le godet est passé tout près du piéton.');
    send();
    await waitFor(() => expect(api.history.post).toHaveLength(2));
    await settle();
    describeIt('Le godet est passé très près du piéton.');
    send();
    await waitFor(() => expect(api.history.post).toHaveLength(3));
    const [first, second, third] = posted();
    expect(second!.requestId).toBe(first!.requestId);
    expect(third!.requestId).toBe(first!.requestId);
  });

  it('takes a new requestId after a refusal (4xx): nothing was kept, the corrected draft is a new report', async () => {
    api.onPost(URL).replyOnce(400, { statusCode: 400, message: 'invalid', errors: [{ field: 'description', code: 'form.errors.invalid' }] }).onPost(URL).replyOnce(201, event({ kind: HseEventKind.NEAR_MISS }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Déclarer un accident' }));
    fireEvent.click(screen.getByLabelText('Presqu’accident'));
    describeIt('Le godet est passé près du piéton.');
    send();
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    await settle();
    describeIt('Le godet est passé tout près du piéton.');
    send();
    await waitFor(() => expect(api.history.post).toHaveLength(2));
    const [first, second] = posted();
    expect(second!.requestId).not.toBe(first!.requestId);
  });

  it('says the API’s refusal under its field', async () => {
    api.onPost(URL).reply(400, { statusCode: 400, message: 'invalid', errors: [{ field: 'victims', code: 'hse.errors.victimNotOnWorksite' }] });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Déclarer un accident' }));
    describeIt('Chute');
    fireEvent.click(await screen.findByLabelText('\u2068Karim Benali\u2069'));
    fireEvent.change(screen.getByLabelText('Gravité'), { target: { value: 'first_aid' } });
    send();
    const said = await screen.findByText('Une des personnes choisies n’est pas sur ce chantier.');
    // Under the field it is about, announced with it — not in a general alert.
    expect(said.id).toBe('hse-victims-error');
    expect(said.closest('fieldset')?.getAttribute('aria-describedby')).toBe('hse-victims-error');
    expect(screen.queryByText('La déclaration n’a pas été envoyée. Réessayez.')).toBeNull();
  });

  it('cannot report an accident when the day’s team is unread — a near miss still goes', async () => {
    api.onPost(URL).reply(201, event({ kind: HseEventKind.NEAR_MISS }));
    show(null);
    fireEvent.click(await screen.findByRole('button', { name: 'Déclarer un accident' }));
    expect(await screen.findByText(/L’équipe du chantier n’a pas pu être lue/)).toBeTruthy();
    describeIt('Chute');
    send();
    await waitFor(() => expect(screen.getByText('Choisissez qui a été touché : de 1 à 10 personnes.')).toBeTruthy());
    expect(api.history.post).toHaveLength(0);
    fireEvent.click(screen.getByLabelText('Presqu’accident'));
    send();
    await waitFor(() => expect(api.history.post).toHaveLength(1));
  });

  it('names each worker isolated — an Arabic name never reorders the label around it', async () => {
    show([{ workerId: 'w-9', name: 'سامي' }]);
    fireEvent.click(await screen.findByRole('button', { name: 'Déclarer un accident' }));
    expect(await screen.findByLabelText('\u2068سامي\u2069')).toBeTruthy();
  });

  it('while the team is being read: said as loading, never as unreadable — and no accident sent yet', async () => {
    api.onGet(TEAM_URL).reply(() => new Promise(() => undefined));
    renderWithProviders(<HseEvents worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Déclarer un accident' }));
    describeIt('Chute');
    send();
    await waitFor(() => expect(screen.getByText('Choisissez qui a été touché : de 1 à 10 personnes.')).toBeTruthy());
    expect(screen.queryByText(/n’a pas pu être lue/)).toBeNull();
    expect(api.history.post).toHaveLength(0);
  });

  it('two of the same name: the trade after it, the advice once one nothing tells apart is ticked', async () => {
    show([
      { workerId: 'w-1', name: 'Ali', qualification: 'Maçon' },
      { workerId: 'w-2', name: 'Ali', alike: true },
    ]);
    fireEvent.click(await screen.findByRole('button', { name: 'Déclarer un accident' }));
    fireEvent.click(await screen.findByLabelText('\u2068Ali\u2069 · \u2068Maçon\u2069'));
    expect(screen.queryByText(/^Plusieurs ouvriers portent ce nom/)).toBeNull();
    fireEvent.click(screen.getByLabelText('\u2068Ali\u2069'));
    expect(screen.getByText(/^Plusieurs ouvriers portent ce nom/)).toBeTruthy();
  });

  it('under hse:report alone — no timesheet:read: the team read from its own route, never the roll call; an accident goes', async () => {
    api.onPost(URL).reply(201, event());
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Déclarer un accident' }));
    fireEvent.click(await screen.findByLabelText('\u2068Karim Benali\u2069'));
    describeIt('Chute');
    fireEvent.change(screen.getByLabelText('Gravité'), { target: { value: 'first_aid' } });
    send();
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    const asked = api.history.get.map((call) => call.url ?? '');
    expect(asked.filter((url) => url.includes('/attendance/'))).toEqual([]);
    // Today's, and read again after the send (under the reports' key): a refusal may mean the team changed.
    expect(asked.filter((url) => TEAM_URL.test(url))).toEqual([`${URL}/team?date=${siteToday(new Date())}`, `${URL}/team?date=${siteToday(new Date())}`]);
    expect(screen.queryByText(/vient du pointage/)).toBeNull();
  });
});

describe('correcting and cancelling a report (docs/36 §2.1), under hse:manage', () => {
  const whole = (over: Partial<IHseEvent> = {}) =>
    event({
      taskId: 't-9',
      victims: [{ workerId: 'w-7', name: 'Hedi Jaziri' }],
      severity: HseSeverity.FIRST_AID,
      photos: [{ id: 'f-1' }, { id: 'f-2' }],
      photoCount: 2,
      corrections: [],
      ...over,
    });
  const puts = () => api.history.put.map((call) => JSON.parse(call.data as string) as Record<string, unknown>);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  it('corrects a report read whole: the whole report again, its task and photos kept, why, and the version read', async () => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [whole()]);
    api.onPut(`${URL}/e-1`).reply(200, whole());
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Corriger la déclaration' }));
    // The report's own victim stays offered, though not on today's roll call.
    expect((screen.getByLabelText('\u2068Hedi Jaziri\u2069') as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByLabelText('Ce qui s’est passé'), { target: { value: 'Chute depuis le marchepied, main gauche.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la correction' }));
    expect(await screen.findByText('Dites pourquoi.')).toBeTruthy();
    await settle();
    expect(api.history.put).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('Pourquoi la corriger'), { target: { value: ' Main précisée ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la correction' }));
    await waitFor(() => expect(api.history.put).toHaveLength(1));
    expect(puts()[0]).toEqual({
      kind: 'accident',
      occurredAt: '2026-12-10T08:30:00.000Z',
      place: 'PK 2+300',
      description: 'Chute depuis le marchepied, main gauche.',
      immediateActions: null,
      victims: ['w-7'],
      severity: 'first_aid',
      taskId: 't-9',
      photoIds: ['f-1', 'f-2'],
      reason: 'Main précisée',
      updatedAt: '2026-12-10T11:00:00.000Z',
    });
  });

  it('a photo of the report missing by the time it reaches the API: said, never the raw code', async () => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [whole()]);
    api.onPut(`${URL}/e-1`).reply(400, { statusCode: 400, message: 'x', errors: [{ field: 'photoIds', code: 'hse.errors.photoRemoved', message: 'x' }] });
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Corriger la déclaration' }));
    fireEvent.change(screen.getByLabelText('Pourquoi la corriger'), { target: { value: 'Lieu précisé' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la correction' }));
    expect(await screen.findByText('Une photo de la déclaration manque : relisez-la, puis recommencez.')).toBeTruthy();
    expect(screen.queryByText(/photoRemoved/)).toBeNull();
  });

  it('judges a correction on the clock of the reporting — ten days on, a report of then is not too old', async () => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    const old = whole({ occurredAt: '2026-11-25T08:00:00.000Z', reportedAt: '2026-11-25T09:00:00.000Z' });
    api.onGet(URL).reply(200, [old]);
    api.onPut(`${URL}/e-1`).reply(200, old);
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Corriger la déclaration' }));
    // The picker stops at the reporting, not at now.
    expect(screen.getByLabelText('Quand').getAttribute('max')).toBe('2026-11-25T10:00');
    // The browser draws the field in its own language: the moment is also written below in the app's, and the field says its language.
    const field = screen.getByLabelText('Quand');
    expect(field.getAttribute('lang')).toBe('fr');
    fireEvent.change(field, { target: { value: '2026-11-24T21:05' } });
    expect(document.getElementById(field.getAttribute('aria-describedby')!.split(' ')[0]!)?.textContent).toMatch(/^24 nov\. 2026, 21:05( · heure de Tunis)?$/);
    fireEvent.change(screen.getByLabelText('Pourquoi la corriger'), { target: { value: 'Lieu précisé' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la correction' }));
    await waitFor(() => expect(api.history.put).toHaveLength(1));
  });

  it('corrects an old accident asking today’s team, never that day’s: the API takes the last days only', async () => {
    rights.held = new Set(['hse:read', 'hse:manage', 'hse:report']);
    api.onGet(URL).reply(200, [whole({ occurredAt: '2026-11-25T08:00:00.000Z', reportedAt: '2026-11-25T09:00:00.000Z' })]);
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Corriger la déclaration' }));
    expect(await screen.findByLabelText('\u2068Karim Benali\u2069')).toBeTruthy();
    expect(api.history.get.map((call) => call.url ?? '').filter((url) => TEAM_URL.test(url))).toEqual([`${URL}/team?date=${siteToday(new Date())}`]);
    expect(screen.queryByText(/pas en choisir d’autres/)).toBeNull();
  });

  it.each([
    ['without hse:report: the team is not even asked', ['hse:read', 'hse:manage'], 0],
    ['its team refused by the API', ['hse:read', 'hse:manage', 'hse:report'], 1],
  ] as const)('keeps the named, says nobody else can be picked — %s', async (_case, held, asked) => {
    rights.held = new Set(held);
    api.onGet(URL).reply(200, [whole()]);
    api.onPut(`${URL}/e-1`).reply(200, whole());
    api.onGet(TEAM_URL).reply(403);
    renderWithProviders(<HseEvents worksiteId="ws-1" />);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Corriger la déclaration' }));
    expect(await screen.findByText('Vous pouvez garder ou retirer les personnes déjà nommées, pas en choisir d’autres.')).toBeTruthy();
    expect((screen.getByLabelText('\u2068Hedi Jaziri\u2069') as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByText(/Aucun ouvrier n’est affecté/)).toBeNull();
    expect(api.history.get.filter((call) => TEAM_URL.test(call.url ?? ''))).toHaveLength(asked);
    fireEvent.change(screen.getByLabelText('Pourquoi la corriger'), { target: { value: 'Lieu précisé' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la correction' }));
    await waitFor(() => expect(puts()[0]).toMatchObject({ victims: ['w-7'] }));
  });

  it('a near miss made an accident, the team unread: nobody is said to be named, nor can be picked', async () => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [whole({ kind: HseEventKind.NEAR_MISS, victims: [], severity: null })]);
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Corriger la déclaration' }));
    expect(screen.queryByText(/personne ne peut être choisi/)).toBeNull();
    fireEvent.click(screen.getByLabelText('Accident'));
    expect(screen.getByText(/personne ne peut être choisi/)).toBeTruthy();
    expect(screen.queryByText(/personnes déjà nommées/)).toBeNull();
    // Tried anyway: refused, and never told to choose what cannot be chosen.
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la correction' }));
    expect(screen.getByText('Dites la gravité.')).toBeTruthy();
    expect(screen.queryByText(/Choisissez qui a été touché/)).toBeNull();
    expect(screen.getByRole('group', { name: 'Qui a été touché' }).getAttribute('aria-describedby')).toBe(screen.getByText(/personne ne peut être choisi/).id);
    expect(puts()).toHaveLength(0);
  });

  it('offers no correction of a report read in part — it would take off what was withheld — but cancelling, yes', async () => {
    rights.held = new Set(['hse:report', 'hse:manage']);
    api.onGet(URL).reply(200, [event()]);
    show();
    await open();
    expect(screen.queryByRole('button', { name: 'Corriger la déclaration' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Annuler la déclaration' })).toBeTruthy();
  });

  it('offers nothing without hse:manage, nor on a cancelled report', async () => {
    rights.held = new Set(['hse:read']);
    api.onGet(URL).reply(200, [whole()]);
    show();
    await open();
    expect(screen.queryByRole('button', { name: /Corriger|Annuler la déclaration/ })).toBeNull();
    cleanup();
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [whole({ cancelled: { at: '2026-12-10T12:00:00.000Z', byLabel: 'Amel B.', reason: 'Doublon' } })]);
    show();
    await open();
    expect(screen.queryByRole('button', { name: /Corriger|Annuler la déclaration/ })).toBeNull();
  });

  it('cancels with why — never without — and says a change in between', async () => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [whole()]);
    api.onPost(`${URL}/e-1/cancel`).replyOnce(409, { statusCode: 409, message: 'stale', errors: [{ field: 'updatedAt', code: 'form.errors.stale' }] });
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Annuler la déclaration' }));
    const confirm = () =>
      fireEvent.click(screen.getAllByRole('button', { name: 'Annuler la déclaration' }).find((button) => button.getAttribute('type') === 'submit')!);
    confirm();
    expect(await screen.findByText('Dites pourquoi.')).toBeTruthy();
    await settle();
    expect(api.history.post).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Pourquoi l’annuler'), { target: { value: ' Déclarée deux fois ' } });
    confirm();
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    expect(JSON.parse(api.history.post[0]!.data as string)).toEqual({ reason: 'Déclarée deux fois' });
    expect(await screen.findByText('La déclaration a changé entre-temps : relisez-la, puis recommencez.')).toBeTruthy();
  });

  it.each([
    ['a code this screen does not know yet (a future alreadyCancelled)', { statusCode: 409, message: 'x', errors: [{ field: 'eventId', code: 'hse.errors.alreadyCancelled', message: 'x' }] }],
    ['no code at all', { statusCode: 409, message: 'x' }],
  ])('a 409 with %s reads as « changed in between » — never « a field is not valid »', async (_case, body) => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [whole()]);
    api.onPost(`${URL}/e-1/cancel`).replyOnce(409, body);
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Annuler la déclaration' }));
    fireEvent.change(screen.getByLabelText('Pourquoi l’annuler'), { target: { value: 'Doublon' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Annuler la déclaration' }).find((button) => button.getAttribute('type') === 'submit')!);
    expect(await screen.findByText('La déclaration a changé entre-temps : relisez-la, puis recommencez.')).toBeTruthy();
    expect(screen.queryByText(/pas valide/)).toBeNull();
  });
});

describe('what follows a report (docs/36 §2.2), under hse:manage', () => {
  const OWNERS = [
    { id: 'u-2', label: 'Amel Ben Salah' },
    { id: 'u-3', label: 'Nabil Haddad' },
  ];
  const todo = { id: 'a-1', text: 'Poser un garde-corps', dueOn: null, ownerLabel: 'Nabil H.', doneAt: null, doneByLabel: null };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  it('adds an action — what, who by the owners read, for when — and reads the list again', async () => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [event()]);
    api.onGet(`${URL}/owners`).reply(200, OWNERS);
    api.onPost(`${URL}/e-1/actions`).reply(201, event());
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une suite' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter la suite' }));
    expect(await screen.findByText('Dites ce qui doit être fait.')).toBeTruthy();
    await settle();
    expect(api.history.post).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Ce qui doit être fait'), { target: { value: ' Poser un garde-corps ' } });
    await screen.findByRole('option', { name: /Nabil Haddad/ });
    fireEvent.change(screen.getByLabelText('Qui s’en charge'), { target: { value: 'u-3' } });
    fireEvent.change(screen.getByLabelText('Pour quand'), { target: { value: '2026-12-20' } });
    const reads = api.history.get.filter((call) => call.url === URL).length;
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter la suite' }));
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    expect(posted()[0]).toEqual({ requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), text: 'Poser un garde-corps', ownerId: 'u-3', dueOn: '2026-12-20' });
    await waitFor(() => expect(api.history.get.filter((call) => call.url === URL).length).toBeGreaterThan(reads));
    expect(screen.queryByLabelText('Ce qui doit être fait')).toBeNull();
  });

  it('an owner gone from the worksite meanwhile: said, the choice taken off and the owners read again', async () => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [event()]);
    api.onGet(`${URL}/owners`).reply(200, OWNERS);
    api.onPost(`${URL}/e-1/actions`).replyOnce(400, { statusCode: 400, message: 'x', errors: [{ field: 'ownerId', code: 'hse.errors.ownerNotOnWorksite', message: 'x' }] });
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une suite' }));
    fireEvent.change(screen.getByLabelText('Ce qui doit être fait'), { target: { value: 'Garde-corps' } });
    await screen.findByRole('option', { name: /Amel Ben Salah/ });
    fireEvent.change(screen.getByLabelText('Qui s’en charge'), { target: { value: 'u-2' } });
    const ownerReads = () => api.history.get.filter((call) => call.url === `${URL}/owners`).length;
    const before = ownerReads();
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter la suite' }));
    expect(await screen.findByText('Cette personne n’a plus accès au chantier : choisissez-en une autre.')).toBeTruthy();
    expect((screen.getByLabelText('Qui s’en charge') as HTMLSelectElement).value).toBe('');
    await waitFor(() => expect(ownerReads()).toBeGreaterThan(before));
  });

  it('one action however many sends: its key kept after a cut, even through a 400 that follows — then a new form, a new key', async () => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [event()]);
    api.onGet(`${URL}/owners`).reply(200, OWNERS);
    api
      .onPost(`${URL}/e-1/actions`)
      .networkErrorOnce()
      .onPost(`${URL}/e-1/actions`)
      .replyOnce(400, { statusCode: 400, message: 'x', errors: [{ field: 'dueOn', code: 'form.errors.invalid', message: 'x' }] })
      .onPost(`${URL}/e-1/actions`)
      .reply(201, event());
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une suite' }));
    fireEvent.change(screen.getByLabelText('Ce qui doit être fait'), { target: { value: 'Garde-corps' } });
    const send = () => fireEvent.click(screen.getByRole('button', { name: 'Ajouter la suite' }));
    send();
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    await screen.findByText('La déclaration n’a pas été envoyée. Réessayez.');
    send();
    await waitFor(() => expect(api.history.post).toHaveLength(2));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Ajouter la suite' })[0]!.hasAttribute('disabled')).toBe(false));
    send();
    await waitFor(() => expect(api.history.post).toHaveLength(3));
    const keys = posted().map((body) => body.requestId);
    expect(new Set(keys).size).toBe(1);
    await waitFor(() => expect(screen.queryByLabelText('Ce qui doit être fait')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une suite' }));
    fireEvent.change(screen.getByLabelText('Ce qui doit être fait'), { target: { value: 'Autre chose' } });
    send();
    await waitFor(() => expect(api.history.post).toHaveLength(4));
    expect(posted()[3]!.requestId).not.toBe(keys[0]);
  });

  it('a resend the API already had: « already recorded », the form closed — never a draft kept as new', async () => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [event()]);
    api.onGet(`${URL}/owners`).reply(200, OWNERS);
    api.onPost(`${URL}/e-1/actions`).reply(200, { ...event(), replayed: true });
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une suite' }));
    fireEvent.change(screen.getByLabelText('Ce qui doit être fait'), { target: { value: 'Garde-corps' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter la suite' }));
    expect(await screen.findByText('Cette suite était déjà enregistrée : la voici dans la liste.')).toBeTruthy();
    expect(screen.queryByLabelText('Ce qui doit être fait')).toBeNull();
    // A new action: the notice goes.
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une suite' }));
    expect(screen.queryByText(/déjà enregistrée/)).toBeNull();
  });

  it('a first creation says nothing more', async () => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [event()]);
    api.onGet(`${URL}/owners`).reply(200, OWNERS);
    api.onPost(`${URL}/e-1/actions`).reply(201, { ...event(), replayed: false });
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une suite' }));
    fireEvent.change(screen.getByLabelText('Ce qui doit être fait'), { target: { value: 'Garde-corps' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter la suite' }));
    await waitFor(() => expect(screen.queryByLabelText('Ce qui doit être fait')).toBeNull());
    expect(screen.queryByText(/déjà enregistrée/)).toBeNull();
  });

  it('a refusal alone renews the key — nothing was saved', async () => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [event()]);
    api.onGet(`${URL}/owners`).reply(200, OWNERS);
    api
      .onPost(`${URL}/e-1/actions`)
      .replyOnce(400, { statusCode: 400, message: 'x', errors: [{ field: 'dueOn', code: 'form.errors.invalid', message: 'x' }] })
      .onPost(`${URL}/e-1/actions`)
      .reply(201, event());
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une suite' }));
    fireEvent.change(screen.getByLabelText('Ce qui doit être fait'), { target: { value: 'Garde-corps' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter la suite' }));
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ajouter la suite' }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter la suite' }));
    await waitFor(() => expect(api.history.post).toHaveLength(2));
    expect(posted()[1]!.requestId).not.toBe(posted()[0]!.requestId);
  });

  it('names each owner isolated in the list: a name cannot turn the line around', async () => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [event()]);
    api.onGet(`${URL}/owners`).reply(200, [{ id: 'u-9', label: 'עמית \u202Ex' }]);
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une suite' }));
    const option = await screen.findByRole('option', { name: /x/ });
    expect(option.textContent).toBe('\u2068עמית \u202Ex\u2069');
  });

  it('owners unread: the action is still added, with nobody', async () => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [event()]);
    api.onGet(`${URL}/owners`).reply(500);
    api.onPost(`${URL}/e-1/actions`).reply(201, event());
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une suite' }));
    expect(await screen.findByText(/La liste des responsables n’a pas pu être lue/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Ce qui doit être fait'), { target: { value: 'Garde-corps' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter la suite' }));
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    expect(posted()[0]).toEqual({ requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), text: 'Garde-corps', ownerId: null, dueOn: null });
  });

  it('marks an action done, once — done by another meanwhile, said', async () => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [event({ actions: [todo, { ...todo, id: 'a-2', doneAt: '2026-12-10T12:00:00.000Z', doneByLabel: 'Amel B.' }] })]);
    api.onPost(`${URL}/e-1/actions/a-1/done`).replyOnce(409, { statusCode: 409, message: 'x', errors: [{ field: 'actionId', code: 'hse.errors.actionAlreadyDone', message: 'x' }] });
    show();
    await open();
    // The open one only.
    expect(screen.getAllByRole('button', { name: 'Marquer faite' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Marquer faite' }));
    expect(await screen.findByText('Cette suite était déjà marquée faite : la liste est relue.')).toBeTruthy();
    expect(api.history.post[0]!.url).toBe(`${URL}/e-1/actions/a-1/done`);
    expect(api.history.post[0]!.data).toBeUndefined();
  });

  it('closes an accident with no action, with why; a near miss, one with an action or one closed is not offered it', async () => {
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [event()]);
    api.onPost(`${URL}/e-1/close`).reply(200, event());
    show();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Clore sans suite' }));
    const confirm = () => fireEvent.click(screen.getAllByRole('button', { name: 'Clore sans suite' }).find((button) => button.getAttribute('type') === 'submit')!);
    confirm();
    expect(await screen.findByText('Dites pourquoi.')).toBeTruthy();
    await settle();
    expect(api.history.post).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Pourquoi aucune suite'), { target: { value: ' Geste isolé, rien à changer ' } });
    confirm();
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    expect(posted()[0]).toEqual({ reason: 'Geste isolé, rien à changer' });

    for (const one of [
      event({ kind: HseEventKind.NEAR_MISS }),
      event({ actions: [todo] }),
      event({ closing: { at: '2026-12-10T12:00:00.000Z', byLabel: 'Amel B.', reason: 'Geste isolé' } }),
    ]) {
      cleanup();
      api.onGet(URL).reply(200, [one]);
      show();
      await open();
      expect(screen.queryByRole('button', { name: 'Clore sans suite' })).toBeNull();
    }
  });

  it('says a closing — why under hse:read only, as the API sends it', async () => {
    rights.held = new Set(['hse:read']);
    api.onGet(URL).reply(200, [event({ closing: { at: '2026-12-10T12:00:00.000Z', byLabel: 'Amel B.', reason: 'Geste isolé' } })]);
    show();
    await open();
    expect(screen.getByText(/Close sans suite le/)).toBeTruthy();
    expect(screen.getByText('Geste isolé')).toBeTruthy();
  });

  it('offers nothing to follow without hse:manage, nor on a cancelled report', async () => {
    rights.held = new Set(['hse:read']);
    api.onGet(URL).reply(200, [event({ actions: [todo] })]);
    show();
    await open();
    expect(screen.queryByRole('button', { name: /Ajouter une suite|Marquer faite|Clore sans suite/ })).toBeNull();
    expect(api.history.get.some((call) => call.url === `${URL}/owners`)).toBe(false);
    cleanup();
    rights.held = new Set(['hse:read', 'hse:manage']);
    api.onGet(URL).reply(200, [event({ actions: [todo], cancelled: { at: '2026-12-10T12:00:00.000Z', byLabel: 'Amel B.', reason: 'Doublon' } })]);
    show();
    await open();
    expect(screen.queryByRole('button', { name: /Ajouter une suite|Marquer faite|Clore sans suite/ })).toBeNull();
  });
});

describe('a report as a newer API may send it', () => {
  it('a severity this screen does not know: no badge, never a raw key — the report still shown', async () => {
    rights.held = new Set(['hse:read']);
    api.onGet(URL).reply(200, [event({ severity: 'fatal' as never })]);
    show();
    expect(await screen.findByRole('button', { name: /PK 2\+300/ })).toBeTruthy();
    expect(screen.queryByText(/fatal|severity\./)).toBeNull();
  });

  it('two corrections at the same instant: both said, each with its own key', async () => {
    rights.held = new Set(['hse:read']);
    const at = '2026-12-10T11:00:00.000Z';
    api.onGet(URL).reply(200, [event({ corrections: [{ at, byLabel: 'Amel B.', reason: 'Mauvais PK' }, { at, byLabel: 'Amel B.', reason: 'Mauvaise heure' }] })]);
    const warned = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    show();
    await open();
    expect(screen.getByText('Mauvais PK')).toBeTruthy();
    expect(screen.getByText('Mauvaise heure')).toBeTruthy();
    expect(warned.mock.calls.flat().join(' ')).not.toMatch(/same key/);
    warned.mockRestore();
  });
});
