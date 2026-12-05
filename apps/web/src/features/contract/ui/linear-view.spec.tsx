import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ILinearLayer, ILinearView } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { LinearView } from './linear-view';

/**
 * The road, layer by layer: the planned stretch outlined, what is done
 * filled, on one line for the whole worksite — and said in words too, for
 * whoever does not see the drawing.
 */

const layer = (overrides: Partial<ILinearLayer> = {}): ILinearLayer => ({
  taskContractItemId: 's-1',
  taskId: 't-1',
  taskLabel: 'Tranche 1',
  contractItemId: 'ci-1',
  number: '3.1',
  label: 'Couche de base',
  unit: 'm3',
  planned: { startM: 0, endM: 1000 },
  done: [{ startM: 0, endM: 700 }],
  doneMetres: 700,
  doneWithinPlannedMetres: 700,
  entriesWithoutPk: 1,
  ...overrides,
});

const view = (overrides: Partial<ILinearView> = {}): ILinearView => ({
  worksiteId: 'ws-1',
  extent: { startM: 0, endM: 2000 },
  layers: [layer()],
  total: 1,
  page: 1,
  limit: 50,
  ...overrides,
});

let mock: MockAdapter;

beforeEach(() => {
  mock = new MockAdapter(apiClient);
});

afterEach(() => {
  mock.restore();
  cleanup();
});

describe('LinearView', () => {
  it('draws each layer on the worksite’s line, and says it in words', async () => {
    mock.onGet(/\/worksites\/ws-1\/linear-view/).reply(200, view());
    renderWithProviders(<LinearView worksiteId="ws-1" />);

    expect(await screen.findByText('3.1 · Couche de base')).toBeTruthy();
    expect(screen.getByText('Tranche 1')).toBeTruthy();
    expect(screen.getByText(/700 m faits sur 1[\s ]?000 m prévus/)).toBeTruthy();
    expect(screen.getByText(/1 saisie sans PK/)).toBeTruthy();
    const line = screen.getByRole('img');
    expect(line.getAttribute('dir')).toBe('ltr');
    expect(line.getAttribute('aria-label')).toContain('Prévu PK 0+000 → 1+000');
    // Half the line planned, a third and more done.
    const [planned, done] = Array.from(line.querySelectorAll('span')) as HTMLElement[];
    expect(planned!.style.width).toBe('50%');
    expect(done!.style.width).toBe('35%');
    expect(screen.getByText('PK 2+000')).toBeTruthy();
  });

  it('says when a layer has no planned stretch', async () => {
    mock.onGet(/\/worksites\/ws-1\/linear-view/).reply(200, view({ layers: [layer({ planned: null, doneWithinPlannedMetres: null })] }));
    renderWithProviders(<LinearView worksiteId="ws-1" />);

    expect(await screen.findByText(/Aucun tronçon prévu/)).toBeTruthy();
    expect(screen.getByText(/700 m faits/)).toBeTruthy();
  });

  it('shows the way out of an empty road', async () => {
    mock.onGet(/\/worksites\/ws-1\/linear-view/).reply(200, view({ layers: [], extent: null, total: 0 }));
    renderWithProviders(<LinearView worksiteId="ws-1" />);

    expect(await screen.findByText("Rien à placer sur la route pour l'instant")).toBeTruthy();
  });

  it('goes through the layers a page at a time', async () => {
    mock.onGet(/\/worksites\/ws-1\/linear-view/).reply((config) => {
      const page = Number(new URL(config.url!, 'http://x').searchParams.get('page'));
      return [200, view({ total: 120, page, layers: [layer({ taskContractItemId: `s-${page}`, number: `${page}.1` })] })];
    });
    renderWithProviders(<LinearView worksiteId="ws-1" />);

    expect(await screen.findByText('Page 1 sur 3')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Précédent' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Suivant' }));

    expect(await screen.findByText('2.1 · Couche de base')).toBeTruthy();
    await waitFor(() => expect(mock.history.get.at(-1)?.url).toContain('page=2&limit=50'));
  });

  it('says so when it cannot load', async () => {
    mock.onGet(/\/worksites\/ws-1\/linear-view/).reply(500);
    renderWithProviders(<LinearView worksiteId="ws-1" />);

    expect(await screen.findByText("La vue linéaire n'a pas pu être chargée.")).toBeTruthy();
  });
});
