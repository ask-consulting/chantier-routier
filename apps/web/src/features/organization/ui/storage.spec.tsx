import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, storageLevel } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { StorageNotice, StorageUsage } from './storage';

let manages = true;
let settled = true;
vi.mock('@/features/auth', () => ({
  useAccessSettled: () => settled,
  usePermission: (permission: Permission) => permission === Permission.ORGANIZATION_MANAGE && manages,
}));

const MB = 1024 * 1024;
const usage = (megabytes: number) => ({ usedBytes: megabytes * MB, limitBytes: 500 * MB, level: storageLevel(megabytes * MB, 500 * MB) });
const LOW = /est presque plein/;
const FULL = /est plein ou presque : de nouveaux fichiers peuvent être refusés/;

let api: MockAdapter;
beforeEach(() => {
  manages = true;
  settled = true;
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  cleanup();
});
const read = () => waitFor(() => expect(api.history.get).toHaveLength(1));
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

describe('the company’s space', () => {
  it.each([
    [420, LOW, FULL],
    [495, FULL, LOW],
  ])('at %i MB of 500: said to whoever manages the company, with the way to the figures', async (megabytes, said, other) => {
    api.onGet('/organization/storage').reply(200, usage(megabytes));
    renderWithProviders(<StorageNotice />);
    expect(await screen.findByText(said)).toBeTruthy();
    expect(screen.queryByText(other)).toBeNull();
    expect(screen.getByRole('link', { name: 'Voir l’espace utilisé' }).getAttribute('href')).toBe('/settings/organization');
  });

  it('says nothing with room enough', async () => {
    api.onGet('/organization/storage').reply(200, usage(100));
    renderWithProviders(<StorageNotice />);
    await read();
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('asks nothing for anyone else', async () => {
    manages = false;
    renderWithProviders(<StorageNotice />);
    await settle();
    expect(api.history.get).toHaveLength(0);
  });

  it('waits for the rights to be read before asking', async () => {
    settled = false;
    api.onGet('/organization/storage').reply(200, usage(420));
    const shown = renderWithProviders(<StorageNotice />);
    await settle();
    expect(api.history.get).toHaveLength(0);
    settled = true;
    shown.rerender(<StorageNotice />);
    expect(await screen.findByText(LOW)).toBeTruthy();
    expect(api.history.get).toHaveLength(1);
  });

  it('the right taken away while it shows: gone at once, what was read forgotten, nothing asked again', async () => {
    api.onGet('/organization/storage').reply(200, usage(420));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const page = () => (
      <QueryClientProvider client={client}>
        <StorageNotice />
      </QueryClientProvider>
    );
    const shown = renderWithProviders(page());
    expect(await screen.findByText(LOW)).toBeTruthy();
    manages = false;
    shown.rerender(page());
    await waitFor(() => expect(screen.queryByText(LOW)).toBeNull());
    await settle();
    expect(client.getQueryData(['organization', 'storage'])).toBeUndefined();
    expect(api.history.get).toHaveLength(1);
  });

  it('shows what is used of the limit, and that nothing is deleted', async () => {
    api.onGet('/organization/storage').reply(200, usage(420.5));
    renderWithProviders(<StorageUsage />);
    expect(await screen.findByText(/420,5\s*Mo\W* utilisés sur \W*500\s*Mo/)).toBeTruthy();
    expect(screen.getByText(LOW)).toBeTruthy();
    expect(screen.getByText(/Rien n’est jamais effacé/)).toBeTruthy();
  });

  it('says when it could not be read, with no figure', async () => {
    api.onGet('/organization/storage').reply(500);
    renderWithProviders(<StorageUsage />);
    expect(await screen.findByText('Impossible de lire l’espace utilisé.', undefined, { timeout: 4000 })).toBeTruthy();
    expect(screen.queryByText(/utilisés sur/)).toBeNull();
  });
});
