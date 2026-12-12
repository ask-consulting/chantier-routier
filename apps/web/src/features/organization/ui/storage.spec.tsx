import { cleanup, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, storageLevel } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { StorageNotice, StorageUsage } from './storage';

let manages = true;
vi.mock('@/features/auth', () => ({ usePermission: (permission: Permission) => permission === Permission.ORGANIZATION_MANAGE && manages }));

const MB = 1024 * 1024;
const usage = (megabytes: number) => ({ usedBytes: megabytes * MB, limitBytes: 500 * MB, level: storageLevel(megabytes * MB, 500 * MB) });
const LOW = /est presque plein/;
const FULL = /est plein ou presque : de nouveaux fichiers peuvent être refusés/;

let api: MockAdapter;
beforeEach(() => {
  manages = true;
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
