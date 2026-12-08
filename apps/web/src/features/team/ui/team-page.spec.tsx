import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, siteToday, type IAttendanceDay, type IAttendanceEntry } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { describeState, nextPresence, placementOf, shiftDay } from '../model/team';
import { TeamPage } from './team-page';

let granted = new Set<Permission>();
/** Set: the rights are held on that worksite only — an unscoped check still sees them, one on another worksite does not. */
let onlyOn: string | null = null;
vi.mock('@/features/auth', () => ({
  usePermission: (permission: Permission, worksiteId?: string) => granted.has(permission) && (onlyOn === null || worksiteId === undefined || worksiteId === onlyOn),
}));

const WS = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const TODAY = siteToday(new Date());
const dayUrl = (worksite = WS, date = TODAY) => `/worksites/${worksite}/attendance/${date}`;

const entry = (over: Partial<IAttendanceEntry>): IAttendanceEntry => ({
  workerId: 'karim',
  workerName: 'Karim Ben Salah',
  qualification: 'Chef',
  present: null,
  hours: null,
  taskId: 'base',
  tasks: [{ id: 'base', label: 'Couche de base' }],
  corrections: [],
  ...over,
});

const day = (over: Partial<IAttendanceDay> = {}): IAttendanceDay => ({
  worksiteId: WS,
  date: TODAY,
  validatedAt: null,
  validatedBy: null,
  entries: [
    entry({}),
    entry({
      workerId: 'sami',
      workerName: 'Sami Gharbi',
      qualification: 'Maçon',
      taskId: null,
      tasks: [
        { id: 'base', label: 'Couche de base' },
        { id: 'bordures', label: 'Bordures' },
      ],
    }),
    entry({ workerId: 'nabil', workerName: 'Nabil Ayari', qualification: 'Chauffeur', taskId: null, tasks: [] }),
  ],
  ...over,
});

let api: MockAdapter;
beforeEach(() => {
  onlyOn = null;
  // jsdom has no modal dialogs: open them as the browser would, minus the focus trap.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  api = new MockAdapter(apiClient);
  granted = new Set([Permission.TIMESHEET_RECORD, Permission.TIMESHEET_MANAGE]);
});
afterEach(() => {
  api.restore();
  cleanup();
});

describe('the roll call rules', () => {
  it('flips present and absent, and makes the untapped present', () => {
    expect(nextPresence({ present: null })).toBe(true);
    expect(nextPresence({ present: false })).toBe(true);
    expect(nextPresence({ present: true })).toBe(false);
  });

  it('moves a day forward and back across months', () => {
    expect(shiftDay('2026-12-01', -1)).toBe('2026-11-30');
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('describes a day in a few words for a correction', () => {
    const tasks = [{ id: 'base', label: 'Couche de base' }];
    const words = { absent: 'Absent', onWorksite: 'Au chantier', removedTask: 'tâche supprimée' };
    expect(describeState({ present: false, taskId: 'base' }, tasks, words)).toBe('Absent');
    expect(describeState({ present: true, taskId: null }, tasks, words)).toBe('Au chantier');
    expect(describeState({ present: true, taskId: 'base' }, tasks, words)).toBe('Couche de base');
    expect(describeState({ present: true, taskId: 'gone' }, tasks, words)).toBe('tâche supprimée');
  });

  it('says where a present day is costed: a task, the worksite, or still to pick', () => {
    expect(placementOf(entry({ present: true }))).toEqual({ kind: 'task', label: 'Couche de base' });
    expect(placementOf(entry({ present: true, taskId: null, tasks: [] }))).toEqual({ kind: 'worksite' });
    expect(
      placementOf(entry({ present: true, taskId: null, tasks: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] })),
    ).toEqual({ kind: 'pick' });
  });
});

describe('TeamPage', () => {
  it('opens on the day asked in the address from a worker’s month — if it is one, and not to come', async () => {
    const past = shiftDay(TODAY, -5);
    for (const [asked, expected] of [[past, past], [shiftDay(TODAY, 1), TODAY], ['n%27importe', TODAY], ['2026-02-31', TODAY], [null, TODAY]] as const) {
      api.reset();
      api.onGet(dayUrl(WS, expected)).reply(200, day({ date: expected }));
      renderWithProviders(<TeamPage worksiteId={WS} initialDate={asked} />);
      await waitFor(() => expect(api.history.get).toHaveLength(1));
      expect(api.history.get[0]?.url).toBe(dayUrl(WS, expected));
      cleanup();
    }
  });

  it('opens on the site’s day, wherever the browser is — Tunis keeps UTC+1 all year', async () => {
    // Winter: 23:30 in UTC is already the 3rd in Tunis. Summer: 22:30 in UTC is still the 2nd in
    // Tunis, already the 3rd in summer time. Between them, a browser's day fails in UTC as in Europe.
    for (const [instant, expected] of [
      ['2026-12-02T23:30:00.000Z', '2026-12-03'],
      ['2026-07-02T22:30:00.000Z', '2026-07-02'],
    ] as const) {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(instant));
      try {
        api.reset();
        api.onGet(dayUrl(WS, expected)).reply(200, day({ date: expected }));
        renderWithProviders(<TeamPage worksiteId={WS} />);
        await waitFor(() => expect(api.history.get).toHaveLength(1));
        expect(api.history.get[0]?.url).toBe(dayUrl(WS, expected));
        cleanup();
      } finally {
        vi.useRealTimers();
      }
    }
  });

  const row = (name: RegExp) => screen.getByRole('button', { name });

  it('shows the roll call of the first worksite today, with the count', async () => {
    api.onGet(dayUrl()).reply(200, day({ entries: [entry({ present: true }), entry({ workerId: 'x', workerName: 'Hedi Jaziri' })] }));
    renderWithProviders(<TeamPage worksiteId={WS} />);

    expect(await screen.findByText('Karim Ben Salah')).toBeTruthy();
    expect(screen.getByText('1 / 2')).toBeTruthy();
    expect(screen.getByText("Aujourd'hui")).toBeTruthy();
    expect(row(/Karim Ben Salah/).textContent).toContain('Couche de base');
    expect(row(/Hedi Jaziri/).textContent).toContain('À pointer');
  });

  it('records a tap and shows what the server kept', async () => {
    api.onGet(dayUrl()).reply(200, day());
    api.onPut(`${dayUrl()}/workers/karim`).reply(200, day({ entries: [entry({ present: true, hours: 8 })] }));
    renderWithProviders(<TeamPage worksiteId={WS} />);

    fireEvent.click(await screen.findByRole('button', { name: /Karim Ben Salah/ }));

    await waitFor(() => expect(row(/Karim Ben Salah/).getAttribute('aria-pressed')).toBe('true'));
    expect(JSON.parse(api.history.put[0]!.data)).toEqual({ present: true });
  });

  it('asks which task for a worker on several, « au chantier » included', async () => {
    api.onGet(dayUrl()).reply(
      200,
      day({ entries: [entry({ workerId: 'sami', workerName: 'Sami Gharbi', present: true, taskId: null, tasks: [{ id: 'base', label: 'Couche de base' }, { id: 'bordures', label: 'Bordures' }] })] }),
    );
    api.onPut(`${dayUrl()}/workers/sami`).reply(200, day());
    renderWithProviders(<TeamPage worksiteId={WS} />);

    const choice = await screen.findByRole('group', { name: 'Tâche de Sami Gharbi' });
    expect(within(choice).getByText('Sur quelle tâche ?')).toBeTruthy();
    fireEvent.click(within(choice).getByRole('button', { name: 'Bordures' }));
    fireEvent.click(within(choice).getByRole('button', { name: 'Au chantier (sans tâche)' }));

    await waitFor(() => expect(api.history.put).toHaveLength(2));
    expect(api.history.put.map((call) => JSON.parse(call.data))).toEqual([
      { present: true, taskId: 'bordures' },
      { present: true, taskId: null },
    ]);
  });

  it('says « au chantier » for the worksite’s own crew', async () => {
    api.onGet(dayUrl()).reply(200, day({ entries: [entry({ workerName: 'Nabil Ayari', present: true, taskId: null, tasks: [] })] }));
    renderWithProviders(<TeamPage worksiteId={WS} />);

    expect((await screen.findByRole('button', { name: /Nabil Ayari/ })).textContent).toContain('Au chantier');
  });

  it('validates the day, then locks it', async () => {
    api.onGet(dayUrl()).reply(200, day());
    api.onPost(`${dayUrl()}/validate`).reply(
      200,
      day({ validatedAt: '2026-12-02T17:00:00.000Z', entries: [entry({ present: true })] }),
    );
    renderWithProviders(<TeamPage worksiteId={WS} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Valider le pointage' }));

    expect(await screen.findByText(/seul un conducteur de travaux/)).toBeTruthy();
    expect(screen.getByText('Pointage validé : 1 présent.')).toBeTruthy();
    expect((row(/Karim Ben Salah/) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Valider le pointage' })).toBeNull();
  });

  it('lets somebody who may correct still change a validated day — saying why', async () => {
    granted.add(Permission.TIMESHEET_CORRECT);
    api.onGet(dayUrl()).reply(
      200,
      day({ validatedAt: '2026-12-02T17:00:00.000Z', entries: [entry({ present: true })] }),
    );
    api.onPut(`${dayUrl()}/workers/karim`).reply(200, day({ validatedAt: '2026-12-02T17:00:00.000Z' }));
    renderWithProviders(<TeamPage worksiteId={WS} />);

    expect(await screen.findByText('Ce jour est validé. Vous pouvez encore le corriger.')).toBeTruthy();
    fireEvent.click(row(/Karim Ben Salah/));

    // Nothing is sent yet: the change waits for its reason.
    const dialog = await screen.findByRole('dialog', { name: 'Corriger le pointage de Karim Ben Salah' });
    expect(api.history.put).toHaveLength(0);
    expect(within(dialog).getByText('Absent')).toBeTruthy();
    const confirm = screen.getByRole('button', { name: 'Corriger' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Motif de la correction' }), {
      target: { value: '  Absent, oublié le matin  ' },
    });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);

    await waitFor(() => expect(api.history.put).toHaveLength(1));
    expect(JSON.parse(api.history.put[0]!.data)).toEqual({
      present: false,
      reason: 'Absent, oublié le matin',
    });
  });

  it('asks why for a task changed on a validated day too, and lets it be cancelled', async () => {
    granted.add(Permission.TIMESHEET_CORRECT);
    api.onGet(dayUrl()).reply(
      200,
      day({
        validatedAt: '2026-12-02T17:00:00.000Z',
        entries: [
          entry({
            workerId: 'sami',
            workerName: 'Sami Gharbi',
            present: true,
            taskId: 'base',
            tasks: [
              { id: 'base', label: 'Couche de base' },
              { id: 'bordures', label: 'Bordures' },
            ],
          }),
        ],
      }),
    );
    renderWithProviders(<TeamPage worksiteId={WS} />);

    const choice = await screen.findByRole('group', { name: 'Tâche de Sami Gharbi' });
    fireEvent.click(within(choice).getByRole('button', { name: 'Bordures' }));
    const dialog = await screen.findByRole('dialog', { name: 'Corriger le pointage de Sami Gharbi' });
    expect(within(dialog).getByText('Bordures')).toBeTruthy();

    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Annuler' })[0]!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.history.put).toHaveLength(0);
  });

  it('shows who corrected a day, when, and why, under the worker', async () => {
    api.onGet(dayUrl()).reply(
      200,
      day({
        validatedAt: '2026-12-02T17:00:00.000Z',
        entries: [
          entry({
            present: false,
            corrections: [
              {
                id: 'c',
                correctedById: 'u',
                correctedBy: 'conducteur@chantia.test',
                correctedAt: '2026-12-02T18:40:00.000Z',
                reason: 'Absent, oublié le matin',
                before: { present: true, hours: 8, taskId: 'base' },
                after: { present: false, hours: 0, taskId: null },
              },
            ],
          }),
        ],
      }),
    );
    renderWithProviders(<TeamPage worksiteId={WS} />);

    const trace = await screen.findByRole('list', { name: 'Corrections du pointage de Karim Ben Salah' });
    expect(trace.textContent).toContain('par conducteur@chantia.test');
    expect(trace.textContent).toContain('Couche de base → Absent');
    expect(trace.textContent).toContain('« Absent, oublié le matin »');
  });

  it('hides the validation from one who validates on another worksite only', async () => {
    onlyOn = 'another-worksite';
    api.onGet(dayUrl()).reply(200, day());
    renderWithProviders(<TeamPage worksiteId={WS} />);

    await screen.findByText('Karim Ben Salah');
    expect(screen.queryByRole('button', { name: 'Valider le pointage' })).toBeNull();
  });

  it('hides the validation from whoever may not validate', async () => {
    granted = new Set([Permission.TIMESHEET_RECORD]);
    api.onGet(dayUrl()).reply(200, day());
    renderWithProviders(<TeamPage worksiteId={WS} />);

    await screen.findByText('Karim Ben Salah');
    expect(screen.queryByRole('button', { name: 'Valider le pointage' })).toBeNull();
  });

  it('goes back a day, never past today, and follows the current worksite', async () => {
    const yesterday = shiftDay(TODAY, -1);
    api.onGet(dayUrl()).reply(200, day());
    api.onGet(dayUrl(WS, yesterday)).reply(200, day({ date: yesterday }));
    // The day chosen stays when the worksite changes.
    api.onGet(dayUrl(OTHER, yesterday)).reply(200, day({ worksiteId: OTHER, entries: [] }));
    const view = renderWithProviders(<TeamPage worksiteId={WS} />);

    const next = screen.getByRole('button', { name: 'Jour suivant' }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Jour précédent' }));
    await waitFor(() => expect(api.history.get.some((call) => call.url === dayUrl(WS, yesterday))).toBe(true));
    expect(next.disabled).toBe(false);

    // Switched in the top bar: the route hands the new worksite in.
    view.rerender(<TeamPage worksiteId={OTHER} />);
    expect(await screen.findByText('Personne à pointer sur ce chantier')).toBeTruthy();
  });

  it('sends whoever staffs the worksite to where it is done, when nobody is on it (#312)', async () => {
    api.onGet(dayUrl()).reply(200, day({ entries: [] }));
    granted.add(Permission.WORKSITE_MANAGE);
    renderWithProviders(<TeamPage worksiteId={WS} />);

    expect(await screen.findByText('Personne à pointer sur ce chantier')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Affecter des ouvriers' }).getAttribute('href')).toBe('/#tasks');
    cleanup();

    // Who only takes the roll call: told to wait, sent nowhere.
    granted.delete(Permission.WORKSITE_MANAGE);
    renderWithProviders(<TeamPage worksiteId={WS} />);
    expect(await screen.findByText(/Dès qu'un conducteur affecte/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Affecter des ouvriers' })).toBeNull();
  });

  it('says so when the save is refused', async () => {
    api.onGet(dayUrl()).reply(200, day());
    api.onPut(`${dayUrl()}/workers/karim`).reply(500, {});
    renderWithProviders(<TeamPage worksiteId={WS} />);

    fireEvent.click(await screen.findByRole('button', { name: /Karim Ben Salah/ }));
    expect(await screen.findByText("L'enregistrement a échoué. Réessayez.")).toBeTruthy();
  });

  it('says so when the day cannot be read', async () => {
    api.onGet(dayUrl()).reply(500, {});
    renderWithProviders(<TeamPage worksiteId={WS} />);
    expect(await screen.findByText('Impossible de charger le pointage.')).toBeTruthy();
  });
});
