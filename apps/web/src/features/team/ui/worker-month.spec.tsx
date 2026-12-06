import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import ar from '../../../../messages/ar.json';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { monthOf, nextMonth, previousMonth, type IWorkerAttendanceMonth } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import { monthAsked, WorkerMonth } from './worker-month';

const asked = { month: null as string | null };
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(asked.month === null ? '' : `month=${asked.month}`) }));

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

  it('shows the days — present or not, on which task, validated — and no pay without `pay`', async () => {
    asked.month = '2026-11';
    mock.onGet(url('2026-11')).reply(200, month('2026-11'));
    renderWithProviders(<WorkerMonth worksiteId={WORKSITE} workerId={WORKER} />);

    expect(await screen.findByText('Chef d’équipe')).toBeTruthy();
    expect(screen.getByText('2 jours présents')).toBeTruthy();
    expect(screen.getByText('Terrassement')).toBeTruthy();
    expect(screen.getAllByText('Sur le chantier')).toHaveLength(2);
    expect(screen.getAllByText('Présent')).toHaveLength(2);
    expect(screen.getByText('Absent')).toBeTruthy();
    expect(screen.getByText('Validé')).toBeTruthy();
    expect(screen.queryByText(/Paie du mois/)).toBeNull();
  });

  it('shows the pay the API worked out, as it is — and the days paid by the task left out of it', async () => {
    asked.month = '2026-11';
    mock.onGet(url('2026-11')).reply(200, month('2026-11', { total: 135_500, daysByTask: 1 }));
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
    cleanup();

    // A month ahead, asked by hand: shown, but nothing further.
    asked.month = nextMonth(CURRENT);
    mock.onGet(url(nextMonth(CURRENT))).reply(200, month(nextMonth(CURRENT)));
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

  it('says it in Arabic, with Latin digits', async () => {
    asked.month = '2026-11';
    mock.onGet(url('2026-11')).reply(200, month('2026-11', { total: 135_500, daysByTask: 0 }));
    render(
      <NextIntlClientProvider locale="ar" messages={ar}>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <WorkerMonth worksiteId={WORKSITE} workerId={WORKER} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('يوما حضور')).toBeTruthy();
    const pay = screen.getByText(/أجر الشهر/);
    expect(pay.textContent).toMatch(/135/);
    expect(pay.textContent).not.toMatch(/[٠-٩]/);
  });
});
