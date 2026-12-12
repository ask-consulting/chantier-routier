import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import ar from '../../../../messages/ar.json';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AbsenceKind, AbsencePart, ATTENDANCE_AUTO_REASONS, monthOf, previousMonth, type IWorkerAttendanceMonth } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import { monthAsked, WorkerMonth } from './worker-month';

const asked = { month: null as string | null };
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(asked.month === null ? '' : `month=${asked.month}`) }));
/** The permissions held: the pay is shown to one who reads it, the roll call opened to one who records it. */
const held = vi.hoisted(() => ({ permissions: new Set<string>() }));
vi.mock('@/features/auth', () => ({ usePermission: (permission: string) => held.permissions.has(permission) }));

const WORKSITE = 'w-1';
const WORKER = 'k-1';
const CURRENT = monthOf(new Date());
const url = (month: string) => `/worksites/${WORKSITE}/workers/${WORKER}/attendance?month=${month}`;

const month = (at: string, pay?: IWorkerAttendanceMonth['pay']): IWorkerAttendanceMonth => ({
  workerId: WORKER,
  workerName: 'Karim Benali',
  qualification: 'Chef d’équipe',
  worksiteId: WORKSITE,
  month: at,
  days: [
    { date: `${at}-02`, present: true, task: { id: 't-1', label: 'Terrassement' }, validated: true },
    { date: `${at}-03`, present: false, task: null, validated: false },
    { date: `${at}-04`, present: true, task: null, validated: false },
  ],
  ...(pay ? { pay } : {}),
});

let mock: MockAdapter;
beforeEach(() => {
  asked.month = null;
  held.permissions = new Set();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
  setCurrency('TND');
  mock = new MockAdapter(apiClient);
});
afterEach(() => {
  mock.restore();
  cleanup();
});

describe('a worker’s month on the worksite', () => {
  it('opens on this month when none is asked — or when what is asked is not a month, without asking the API for it', async () => {
    expect(monthAsked(null)).toBe(CURRENT);
    expect(monthAsked('2026-13')).toBe(CURRENT);
    expect(monthAsked('../../etc')).toBe(CURRENT);
    expect(monthAsked('2026-03')).toBe('2026-03');

    asked.month = 'n%27importe';
    mock.onGet(url(CURRENT)).reply(200, month(CURRENT));
    renderWithProviders(<WorkerMonth worksiteId={WORKSITE} workerId={WORKER} />);
    await screen.findByText('Karim Benali');
    expect(mock.history.get.map((request) => request.url)).toEqual([url(CURRENT)]);
  });

  it('lays the month out Monday to Sunday, each day with its icon and its word — never the colour alone', async () => {
    asked.month = '2026-11';
    mock.onGet(url('2026-11')).reply(200, month('2026-11'));
    renderWithProviders(<WorkerMonth worksiteId={WORKSITE} workerId={WORKER} />);
    const grid = await screen.findByRole('table', { name: /Calendrier de novembre 2026/ });

    const heads = within(grid).getAllByRole('columnheader').map((cell) => cell.textContent);
    expect(heads[0]).toMatch(/^lun/);
    expect(heads[6]).toMatch(/^dim/);
    // 1 November 2026 is a Sunday: six blanks before it, on the first row.
    const first = within(grid).getAllByRole('row')[1]!;
    expect(within(first).getAllByRole('cell').slice(0, 6).every((cell) => cell.textContent === '')).toBe(true);

    const day = (n: number) => within(grid).getAllByRole('button').find((button) => button.textContent?.startsWith(String(n)) && /^\d+\D/.test(button.textContent ?? '') && button.textContent?.match(/^\d+/)?.[0] === String(n))!;
    expect(day(1).textContent).toContain('Repos');
    expect(day(2).textContent).toContain('Présent');
    expect(day(2).textContent).toContain('Validé');
    expect(day(2).getAttribute('aria-label')).toContain('Terrassement');
    expect(day(3).textContent).toContain('Absent');
    expect(day(3).textContent).toContain('En attente');
    expect(day(5).textContent).toContain('Non pointé');
    expect(day(2).querySelector('svg')).toBeTruthy();

    expect(screen.getByText('2 jours présents')).toBeTruthy();
    expect(screen.getByText('1 absence')).toBeTruthy();
    expect(screen.getByText('1 validés sur 3')).toBeTruthy();
    expect(screen.queryByText(/Paie du mois/)).toBeNull();
  });

  it('opens a day: its task, its hours, who validated it, what was corrected — and the roll call to correct it, for one who may', async () => {
    asked.month = '2026-11';
    held.permissions = new Set(['timesheet:correct']);
    mock.onGet(url('2026-11')).reply(200, month('2026-11'));
    mock.onGet(`/worksites/${WORKSITE}/attendance/2026-11-02`).reply(200, {
      worksiteId: WORKSITE,
      date: '2026-11-02',
      validatedAt: '2026-11-02T17:00:00.000Z',
      validatedBy: 'Sami Trabelsi',
      entries: [
        {
          workerId: WORKER,
          workerName: 'Karim Benali',
          qualification: null,
          present: true,
          hours: 9,
          taskId: 't-1',
          tasks: [],
          corrections: [
            { id: 'c-1', correctedById: 'u', correctedBy: 'Sami Trabelsi', correctedAt: '2026-11-03T08:00:00.000Z', reason: 'Oubli de la veille', before: { present: false, hours: 0, taskId: null }, after: { present: true, hours: 9, taskId: 't-1' } },
          ],
        },
      ],
    });
    renderWithProviders(<WorkerMonth worksiteId={WORKSITE} workerId={WORKER} />);
    const grid = await screen.findByRole('table');
    fireEvent.click(within(grid).getByRole('button', { name: /Terrassement/ }));

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('9 h')).toBeTruthy();
    expect(within(dialog).getByText(/Validé par \u2068Sami Trabelsi\u2069/)).toBeTruthy();
    expect(within(dialog).getByText(/Oubli de la veille/)).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: 'Corriger dans le pointage' }).getAttribute('href')).toBe('/team?date=2026-11-02');
  });

  it('a leave is said on its day, everywhere the day is read — and an absent worker is on no worksite', async () => {
    asked.month = '2026-11';
    const leave = { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL };
    const half = { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.HALF };
    mock.onGet(url('2026-11')).reply(200, {
      ...month('2026-11'),
      days: [
        { date: '2026-11-03', present: false, absence: leave, task: null, validated: true },
        { date: '2026-11-04', present: true, absence: half, task: { id: 't-1', label: 'Terrassement' }, validated: true },
        { date: '2026-11-05', present: false, absence: null, task: null, validated: true },
      ],
    });
    mock.onGet(`/worksites/${WORKSITE}/attendance/2026-11-03`).reply(200, {
      worksiteId: WORKSITE,
      date: '2026-11-03',
      validatedAt: '2026-11-03T17:00:00.000Z',
      validatedBy: 'Sami',
      entries: [
        {
          workerId: WORKER,
          workerName: 'Karim Benali',
          qualification: null,
          present: false,
          hours: 0,
          taskId: null,
          tasks: [],
          corrections: [
            { id: 'c-1', correctedById: 'u', correctedBy: 'Sami', correctedAt: '2026-11-03T18:00:00.000Z', reason: ATTENDANCE_AUTO_REASONS.presentOnAbsence, before: { present: false, hours: 0, taskId: null }, after: { present: true, hours: 8, taskId: null } },
          ],
        },
      ],
    });
    renderWithProviders(<WorkerMonth worksiteId={WORKSITE} workerId={WORKER} />);
    const grid = await screen.findByRole('table');
    const cell = within(grid).getByRole('button', { name: /Absent · Congé payé · Journée · Validé/ });
    expect(cell.textContent).toContain('Congé payé · Journée');
    expect(within(grid).getByRole('button', { name: /Présent · Congé sans solde · Demi-journée · Terrassement/ })).toBeTruthy();
    expect(within(grid).getByRole('button', { name: /Absent · Validé/ })).toBeTruthy();
    const lines = within(screen.getByRole('list', { name: 'Jours du mois' })).getAllByRole('listitem').map((line) => line.textContent);
    expect(lines[0]).toContain('Congé payé · Journée');
    expect(lines[1]).toContain('Terrassement · Congé sans solde · Demi-journée');
    expect(lines.join()).not.toContain('Sur le chantier');

    fireEvent.click(cell);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Absent · Congé payé · Journée')).toBeTruthy();
    expect(within(dialog).queryByText('Sur le chantier')).toBeNull();
    expect((await within(dialog).findByText(/Marqué présent : la journée d’absence a été retirée/)).textContent).not.toContain('attendance.reasons');
  });

  it('offers no correction to one who may not, and says a day with nothing kept', async () => {
    asked.month = '2026-11';
    mock.onGet(url('2026-11')).reply(200, month('2026-11'));
    mock.onGet(`/worksites/${WORKSITE}/attendance/2026-11-05`).reply(200, { worksiteId: WORKSITE, date: '2026-11-05', validatedAt: null, validatedBy: null, entries: [] });
    renderWithProviders(<WorkerMonth worksiteId={WORKSITE} workerId={WORKER} />);
    const grid = await screen.findByRole('table');
    fireEvent.click(within(grid).getByRole('button', { name: /^5 nov\. 2026 · Non pointé/ }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Rien n’a été pointé ce jour-là.')).toBeTruthy();
    expect(within(dialog).queryByRole('link')).toBeNull();
  });

  it('shows the pay the API worked out only to one who reads the pay — never to a budget reader alone', async () => {
    asked.month = '2026-11';
    mock.onGet(url('2026-11')).reply(200, month('2026-11', { total: 135_500, daysByTask: 1 }));
    held.permissions = new Set(['budget:read']);
    renderWithProviders(<WorkerMonth worksiteId={WORKSITE} workerId={WORKER} />);
    await screen.findByText('Karim Benali');
    expect(screen.queryByText(/Paie du mois/)).toBeNull();
    cleanup();

    held.permissions = new Set(['payroll:read']);
    renderWithProviders(<WorkerMonth worksiteId={WORKSITE} workerId={WORKER} />);
    expect((await screen.findByText(/Paie du mois/)).textContent).toMatch(/135,5/);
    expect(screen.getByText('1 jour payé à la tâche, hors total')).toBeTruthy();
  });

  it('steps back and forth by month — and has no next past this month', async () => {
    asked.month = previousMonth(CURRENT);
    mock.onGet(url(previousMonth(CURRENT))).reply(200, month(previousMonth(CURRENT)));
    renderWithProviders(<WorkerMonth worksiteId={WORKSITE} workerId={WORKER} />);
    await screen.findByText('Karim Benali');
    expect(screen.getByRole('link', { name: 'Précédent' }).getAttribute('href')).toBe(`/team/${WORKER}/month?month=${previousMonth(previousMonth(CURRENT))}`);
    expect(screen.getByRole('link', { name: 'Suivant' }).getAttribute('href')).toBe(`/team/${WORKER}/month?month=${CURRENT}`);
    cleanup();

    asked.month = CURRENT;
    mock.onGet(url(CURRENT)).reply(200, month(CURRENT));
    renderWithProviders(<WorkerMonth worksiteId={WORKSITE} workerId={WORKER} />);
    await screen.findByText('Karim Benali');
    expect(screen.queryByRole('link', { name: 'Suivant' })).toBeNull();
  });

  it('says « not found » on the API’s 404 — a worker of another worksite or company alike', async () => {
    asked.month = '2026-11';
    mock.onGet(url('2026-11')).reply(404, { statusCode: 404, message: 'x' });
    renderWithProviders(<WorkerMonth worksiteId={WORKSITE} workerId={WORKER} />);
    expect(await screen.findByText('Ouvrier introuvable sur ce chantier')).toBeTruthy();
  });

  it('says it in Arabic, the week still from Monday, with Latin digits', async () => {
    asked.month = '2026-11';
    held.permissions = new Set(['payroll:read']);
    mock.onGet(url('2026-11')).reply(200, month('2026-11', { total: 135_500, daysByTask: 0 }));
    render(
      <NextIntlClientProvider locale="ar" messages={ar}>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <WorkerMonth worksiteId={WORKSITE} workerId={WORKER} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('يومين حضور')).toBeTruthy();
    expect(screen.getAllByText('حاضر').length).toBeGreaterThan(0);
    const heads = screen.getAllByRole('columnheader').map((cell) => cell.textContent);
    expect(heads[0]).toMatch(/الاثنين|إثنين|الإثنين/);
    const pay = screen.getByText(/أجر الشهر/);
    expect(pay.textContent).toMatch(/135/);
    expect(document.body.textContent).not.toMatch(/[٠-٩]/);
  });
});
