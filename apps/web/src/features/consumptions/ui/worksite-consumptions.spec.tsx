import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MaterialUnit, type IMaterialConsumption, type IWorksiteTask } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
// Reading only, here: no right to record — cancelling and correcting are `consumption-actions.spec.tsx`'s.
vi.mock('@/features/auth', () => ({ usePermission: () => false }));
import { WorksiteConsumptions } from './worksite-consumptions';

const URL = '/worksites/ws-1/material-consumptions';
const TASKS = [
  { id: 'p', label: 'Terrassement', children: [{ id: 't-1', label: 'Décapage', children: [] }, { id: 't-2', label: 'Remblai', children: [] }] },
] as unknown as IWorksiteTask[];

/** As the contract of #371 answers: the most recent first, cancelled ones included, never a price. */
const LINES: IMaterialConsumption[] = [
  {
    id: 'c-2', clientId: 'k-2', taskId: 't-1', materialId: 'm-sand', labels: { fr: 'Sable', ar: 'رمل' }, label: null,
    unit: MaterialUnit.CUBIC_METRE, quantity: 12.5, usedOn: '2026-12-07', recordedByLabel: 'Hedi J.', recordedAt: '2026-12-07T09:00:00Z',
    cancelledAt: null, cancelledByLabel: null, replacedById: null,
  },
  {
    id: 'c-1', clientId: 'k-1', taskId: 't-1', materialId: 'm-sand', labels: { fr: 'Sable', ar: 'رمل' }, label: null,
    unit: MaterialUnit.CUBIC_METRE, quantity: 15, usedOn: '2026-12-06', recordedByLabel: 'Hedi J.', recordedAt: '2026-12-06T16:00:00Z',
    cancelledAt: '2026-12-07T09:00:00Z', cancelledByLabel: 'Hedi J.', replacedById: 'c-2',
  },
];

let api: MockAdapter;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-07T10:00:00Z'));
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  cleanup();
  vi.useRealTimers();
});

const asked = () => api.history.get.map((request) => request.url);

describe('« Consommé » on the worksite’s materials (docs/25)', () => {
  it('reads the last week, lists the lines — a replaced one struck through, out of the total', async () => {
    api.onGet(/material-consumptions/).reply(200, LINES);
    renderWithProviders(<WorksiteConsumptions worksiteId="ws-1" tasks={TASKS} />);

    const table = await screen.findByRole('table');
    expect(asked()).toEqual([`${URL}?from=2026-12-01&to=2026-12-07`]);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('Terrassement › Décapage')).toBeTruthy();
    expect(within(rows[1]!).getByText(/Corrigé par .Hedi J.. le/)).toBeTruthy();
    expect(within(rows[1]!).getByText('Sable').className).toMatch(/line-through/);
    // 12.5 only: the line it replaced leaves the total.
    const totals = screen.getByRole('region', { name: 'Total sur la période' });
    expect(within(totals).getByText(/^.Sable. : .12,5.m³.$/)).toBeTruthy();
    // The name isolated too: a Latin name keeps its place in an Arabic sentence.
    expect([...within(totals).getByText(/Sable/).textContent!].map((c) => c.codePointAt(0)).slice(0, 1)).toEqual([0x2068]);
  });

  it('agrees a unit with its number, in the lines and the total: « 1 sac », « 6 sacs »', async () => {
    const bag = (id: string, quantity: number): IMaterialConsumption => ({ ...LINES[0]!, id, clientId: id, materialId: 'm-cement', labels: { fr: 'Ciment', ar: 'إسمنت' }, unit: MaterialUnit.BAG, quantity });
    api.onGet(/material-consumptions/).reply(200, [bag('b-1', 1), bag('b-2', 5)]);
    renderWithProviders(<WorksiteConsumptions worksiteId="ws-1" tasks={TASKS} />);

    const table = await screen.findByRole('table');
    expect(within(table).getByText(/^.1.sac.$/)).toBeTruthy();
    expect(within(table).getByText(/^.5.sacs.$/)).toBeTruthy();
    const totals = screen.getByRole('region', { name: 'Total sur la période' });
    expect(within(totals).getByText(/^.Ciment. : .6.sacs.$/)).toBeTruthy();
  });

  it('shows no total when every line of the period is cancelled — no heading over nothing', async () => {
    api.onGet(/material-consumptions/).reply(200, [{ ...LINES[1]!, replacedById: null }]);
    renderWithProviders(<WorksiteConsumptions worksiteId="ws-1" tasks={TASKS} />);

    await screen.findByRole('table');
    expect(screen.queryByRole('region', { name: 'Total sur la période' })).toBeNull();
    expect(screen.queryByText('Total sur la période')).toBeNull();
  });

  it('says when a line was cancelled even with no name for who did it — never an empty name', async () => {
    api.onGet(/material-consumptions/).reply(200, [{ ...LINES[1]!, cancelledByLabel: null, replacedById: null }]);
    renderWithProviders(<WorksiteConsumptions worksiteId="ws-1" tasks={TASKS} />);
    expect(await screen.findByText(/^Annulé le /)).toBeTruthy();
    expect(screen.queryByText(/par\s+le/)).toBeNull();
  });

  it('never shows a price, whatever comes', async () => {
    api.onGet(/material-consumptions/).reply(200, LINES);
    const { container } = renderWithProviders(<WorksiteConsumptions worksiteId="ws-1" tasks={TASKS} />);
    await screen.findByRole('table');
    expect(container.textContent).not.toMatch(/TND|DT|€|prix/i);
  });

  it('asks one task only, chosen among the lowest lines', async () => {
    api.onGet(/material-consumptions/).reply(200, []);
    renderWithProviders(<WorksiteConsumptions worksiteId="ws-1" tasks={TASKS} />);
    await screen.findByText('Rien de consommé sur la période');
    const task = screen.getByLabelText('Tâche');
    expect(within(task).getAllByRole('option').map((option) => option.textContent)).toEqual(['Toutes les tâches', 'Terrassement › Décapage', 'Terrassement › Remblai']);
    fireEvent.change(task, { target: { value: 't-2' } });
    await waitFor(() => expect(asked()).toContain(`${URL}?from=2026-12-01&to=2026-12-07&taskId=t-2`));
  });

  it('asks nothing for a period past 31 days, and says why', async () => {
    api.onGet(/material-consumptions/).reply(200, []);
    renderWithProviders(<WorksiteConsumptions worksiteId="ws-1" tasks={TASKS} />);
    await screen.findByText('Rien de consommé sur la période');
    fireEvent.change(screen.getByLabelText('Du'), { target: { value: '2026-11-01' } });
    expect(await screen.findByText('Une période de 31 jours au plus.')).toBeTruthy();
    expect(asked()).toHaveLength(1);
  });

  it('says a failed reading, and lists nothing', async () => {
    api.onGet(/material-consumptions/).reply(500);
    renderWithProviders(<WorksiteConsumptions worksiteId="ws-1" tasks={TASKS} />);
    expect(await screen.findByText(/n’ont pas pu être lues/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
