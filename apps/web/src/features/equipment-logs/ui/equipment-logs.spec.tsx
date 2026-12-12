import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IEquipmentLog, IEquipmentLogPeriod } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import ar from '../../../../messages/ar.json';

/** The rights held on this worksite only: another one's open nothing here. */
const state = vi.hoisted(() => ({ held: new Set<string>(), month: null as string | null }));
vi.mock('@/features/auth', () => ({
  usePermission: (permission: string, worksiteId?: string) => worksiteId === 'ws-1' && state.held.has(permission),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(state.month ? { month: state.month } : {}) }));
import { EquipmentLogs } from './equipment-logs';

const log = (date: string, over: Partial<IEquipmentLog> = {}): IEquipmentLog => ({
  id: date, worksiteId: 'ws-1', equipmentId: 'm-1', date, meterReading: null, runningHours: 8, breakdownHours: 0,
  tankLiters: null, stationLiters: null, note: null, byLabel: 'Sami G.', clockAdjusted: false, updatedAt: `${date}T18:00:00.000Z`, ...over,
});
const november: IEquipmentLogPeriod = {
  from: '2026-11-01',
  to: '2026-11-30',
  machines: [
    {
      equipmentId: 'm-1', designation: 'Niveleuse', fleetNumber: 'NIV-2', stays: [{ from: '2026-11-02', to: '2026-11-04' }], previousMeter: { reading: 1200, on: '2026-11-01' },
      logs: [
        log('2026-11-02', { meterReading: 1205.5, runningHours: 5.25, breakdownHours: 1.5, tankLiters: 60.5, note: 'Filtre changé' }),
        log('2026-11-03', { meterReading: 1210, byLabel: null }),
      ],
    },
    { equipmentId: 'm-2', designation: 'Compacteur', fleetNumber: null, stays: [{ from: '2026-11-30', to: '2026-11-30' }], previousMeter: null, logs: [] },
  ],
};
const URL_NOVEMBER = '/worksites/ws-1/equipment-logs?from=2026-11-01&to=2026-11-30';

let api: MockAdapter;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-12T10:00:00Z') });
  state.held = new Set(['worksite:read']);
  state.month = '2026-11';
  api = new MockAdapter(apiClient);
  api.onGet(URL_NOVEMBER).reply(200, november);
});
afterEach(() => {
  api.restore();
  cleanup();
  vi.useRealTimers();
});

const show = () => renderWithProviders(<EquipmentLogs worksiteId="ws-1" />);
/** The sums of a machine, by their words. */
const sum = (region: HTMLElement, name: string) => within(region).getAllByText(name)[0]!.nextElementSibling!.textContent;

describe('the equipment log of a worksite', () => {
  it('adds up by machine what it did; what was never noted is a dash, not 0', async () => {
    show();
    const grader = await screen.findByRole('region', { name: /Niveleuse/ });
    expect(['Marche (h)', 'Panne (h)', 'Cuve (L)', 'Station (L)', 'Litres par heure'].map((name) => sum(grader, name))).toEqual(['13,25', '1,5', '60,5', '—', '4,6']);
    expect(within(grader).getByText('1 jour sans relevé')).toBeTruthy();
    const roller = screen.getByRole('region', { name: 'Compacteur' });
    expect(sum(roller, 'Marche (h)')).toBe('—');
    expect(sum(roller, 'Litres par heure')).toBe('—');
  });

  it('gives each day: its gap with its sign, its note, who logged it — or that no log was made', async () => {
    show();
    const table = within(await screen.findByRole('region', { name: /Niveleuse/ })).getByRole('table', { hidden: true });
    const rows = within(table).getAllByRole('row', { hidden: true }).slice(1).map((row) => [...row.children].map((cell) => cell.textContent));
    expect(rows.map((row) => row.slice(1))).toEqual([
      ['1 205,5'.replace(' ', ' '), '+0,25', '5,25', '1,5', '60,5', '—', 'Filtre changé', 'Sami G.'],
      ['1 210', '-3,5', '8', '0', '—', '—', '—', 'Compte supprimé'],
      ['Pas de relevé'],
    ]);
  });

  it('says the same on a phone, as a list', async () => {
    show();
    const days = within(within(await screen.findByRole('region', { name: /Niveleuse/ })).getByRole('list', { hidden: true })).getAllByRole('listitem', { hidden: true });
    expect(days).toHaveLength(3);
    expect(days[0]!.textContent).toContain('+0,25');
    expect(days[0]!.textContent).toContain('Filtre changé');
    expect(days[1]!.textContent).toContain('Compte supprimé');
    expect(days[2]!.textContent).toContain('Pas de relevé');
  });

  it('goes month by month, this one by default, never past it', async () => {
    show();
    expect((await screen.findByRole('link', { name: 'Suivant' })).getAttribute('href')).toBe('/equipment-logs?month=2026-12');
    expect(screen.getByRole('link', { name: 'Précédent' }).getAttribute('href')).toBe('/equipment-logs?month=2026-10');
    cleanup();
    for (const asked of [null, '2027-01', '2026-00', '2026']) {
      state.month = asked;
      api.resetHistory();
      show();
      await waitFor(() => expect(api.history.get.map((call) => call.url)).toEqual(['/worksites/ws-1/equipment-logs?from=2026-12-01&to=2026-12-31']));
      expect(screen.queryByRole('link', { name: 'Suivant' })).toBeNull();
      cleanup();
    }
  });

  it('says there is no machine, or that it could not be read', async () => {
    api.onGet(URL_NOVEMBER).reply(200, { ...november, machines: [] });
    show();
    expect(await screen.findByText('Aucun engin sur ce chantier ce mois-ci.')).toBeTruthy();
    cleanup();
    api.onGet(URL_NOVEMBER).reply(500);
    show();
    expect(await screen.findByText("Impossible de charger le carnet d'engins.")).toBeTruthy();
  });

  it('could not be read: « Réessayer » reads the same month again', async () => {
    api.reset();
    api.onGet(URL_NOVEMBER).replyOnce(500).onGet(URL_NOVEMBER).reply(200, november);
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByRole('region', { name: /Niveleuse/ })).toBeTruthy();
    expect(screen.queryByText("Impossible de charger le carnet d'engins.")).toBeNull();
    expect(api.history.get.map((call) => call.url)).toEqual([URL_NOVEMBER, URL_NOVEMBER]);
  });

  it('in Arabic, names the month as Tunisia does, in Latin digits — and says when no gap is given', async () => {
    renderWithProviders(
      <NextIntlClientProvider locale="ar" messages={ar}>
        <EquipmentLogs worksiteId="ws-1" />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText('نوفمبر 2026')).toBeTruthy();
    // « If a day in between was not logged »: not « it is missing ».
    expect(await screen.findByText(/كي يبدا فمّا نهار ما تسجّلش بيناتهم، الفرق ما يظهرش\.$/)).toBeTruthy();
  });

  it('asks nothing without worksite:read here; taken back, what was read leaves the screen and the memory', async () => {
    state.held = new Set();
    show();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.history.get).toHaveLength(0);
    cleanup();
    state.held = new Set(['worksite:read']);
    const view = show();
    await screen.findByRole('region', { name: /Niveleuse/ });
    state.held = new Set();
    view.rerender(<EquipmentLogs worksiteId="ws-1" />);
    expect(view.container.textContent).toBe('');
    expect(view.queryClient.getQueryCache().findAll({ queryKey: ['equipment-logs'] }).filter((query) => query.state.data !== undefined)).toEqual([]);
  });
});
