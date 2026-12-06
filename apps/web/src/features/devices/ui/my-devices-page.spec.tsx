import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ISessionDevice } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { MyDevicesPage } from './my-devices-page';

const signOut = vi.fn(async () => undefined);
vi.mock('@/features/auth', () => ({ useSession: () => ({ signOut }) }));

const now = Date.now();
const here: ISessionDevice = {
  id: '11111111-1111-4111-8111-111111111111',
  client: 'chrome',
  system: 'windows',
  organizationName: 'Ellouze BTP',
  since: new Date(now - 3 * 86_400_000).toISOString(),
  lastActiveAt: new Date(now - 60_000).toISOString(),
  current: true,
};
const phone: ISessionDevice = {
  ...here,
  id: '22222222-2222-4222-8222-222222222222',
  client: 'chantia',
  system: 'android',
  organizationName: 'Sotrapi',
  current: false,
};
const odd: ISessionDevice = { ...phone, id: '33333333-3333-4333-8333-333333333333', client: null, system: null };

let mock: MockAdapter;

beforeEach(() => {
  mock = new MockAdapter(apiClient);
  signOut.mockClear();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});

afterEach(() => {
  mock.restore();
  cleanup();
});

const confirmDialog = () => within(screen.getByRole('dialog'));

describe('MyDevicesPage', () => {
  it('lists the devices from the closed list — an unknown one said so — this one marked, with its company', async () => {
    mock.onGet('/auth/sessions').reply(200, [here, phone, odd]);
    renderWithProviders(<MyDevicesPage />);

    expect(await screen.findByText('Chrome · Windows')).toBeTruthy();
    expect(screen.getByText('Chantia mobile · Android')).toBeTruthy();
    expect(screen.getByText('Appareil inconnu')).toBeTruthy();
    expect(screen.getByText('Cet appareil')).toBeTruthy();
    expect(screen.getAllByText('Sotrapi')).toHaveLength(2);
  });

  it('signs another device out after asking, and refreshes the list — this browser stays signed in', async () => {
    mock.onGet('/auth/sessions').replyOnce(200, [here, phone]).onGet('/auth/sessions').reply(200, [here]);
    mock.onDelete(`/auth/sessions/${phone.id}`).reply(204);
    renderWithProviders(<MyDevicesPage />);

    const phoneCard = (await screen.findByText('Chantia mobile · Android')).closest('li')!;
    fireEvent.click(within(phoneCard).getByRole('button', { name: 'Déconnecter' }));
    expect(confirmDialog().getByText(/Chantia mobile · Android devra se reconnecter/)).toBeTruthy();
    fireEvent.click(confirmDialog().getByRole('button', { name: 'Déconnecter' }));

    await waitFor(() => expect(screen.queryByText('Chantia mobile · Android')).toBeNull());
    expect(mock.history.delete.map((request) => request.url)).toEqual([`/auth/sessions/${phone.id}`]);
    expect(signOut).not.toHaveBeenCalled();
  });

  it('signs out here when this device is the one ended — by signing out, with no DELETE and no list read again', async () => {
    mock.onGet('/auth/sessions').reply(200, [here, phone]);
    mock.onDelete(`/auth/sessions/${here.id}`).reply(204);
    renderWithProviders(<MyDevicesPage />);

    const hereCard = (await screen.findByText('Chrome · Windows')).closest('li')!;
    fireEvent.click(within(hereCard).getByRole('button', { name: 'Déconnecter' }));
    expect(confirmDialog().getByText('Vous déconnecter ici ?')).toBeTruthy();
    fireEvent.click(confirmDialog().getByRole('button', { name: 'Déconnecter' }));

    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(mock.history.delete).toHaveLength(0);
    // Read once, when the page opened: never again with a session being ended.
    expect(mock.history.get).toHaveLength(1);
  });

  it('signs every other device out — and says it when the limit is reached', async () => {
    mock.onGet('/auth/sessions').reply(200, [here, phone]);
    mock.onPost('/auth/sessions/revoke-others').replyOnce(204).onPost('/auth/sessions/revoke-others').reply(429, {});
    renderWithProviders(<MyDevicesPage />);

    const others = await screen.findByRole('button', { name: 'Déconnecter tous les autres appareils' });
    fireEvent.click(others);
    fireEvent.click(confirmDialog().getByRole('button', { name: 'Déconnecter' }));
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(signOut).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole('button', { name: 'Déconnecter tous les autres appareils' }));
    fireEvent.click(confirmDialog().getByRole('button', { name: 'Déconnecter' }));
    expect(await screen.findByText('Trop de tentatives. Réessayez dans une minute.')).toBeTruthy();
  });

  it('offers nothing to sign out from when this is the only device', async () => {
    mock.onGet('/auth/sessions').reply(200, [here]);
    renderWithProviders(<MyDevicesPage />);

    expect(await screen.findByText('Aucun autre appareil connecté.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Déconnecter tous les autres appareils' })).toBeNull();
  });

  it('reads the list again after a failure — a device already gone disappears', async () => {
    mock.onGet('/auth/sessions').replyOnce(200, [here, phone]).onGet('/auth/sessions').reply(200, [here]);
    mock.onDelete(`/auth/sessions/${phone.id}`).reply(404, {});
    renderWithProviders(<MyDevicesPage />);

    const phoneCard = (await screen.findByText('Chantia mobile · Android')).closest('li')!;
    fireEvent.click(within(phoneCard).getByRole('button', { name: 'Déconnecter' }));
    fireEvent.click(confirmDialog().getByRole('button', { name: 'Déconnecter' }));

    expect(await screen.findByText('La déconnexion a échoué. Réessayez.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Chantia mobile · Android')).toBeNull());
    expect(mock.history.get).toHaveLength(2);
  });

  it('keeps « il y a… » true while the page stays open', async () => {
    // Only the page's clock and the date are fake, and they move only when told:
    // nothing here waits on real time. The queries' own timers stay real.
    vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ['setInterval', 'Date'] });
    try {
      mock.onGet('/auth/sessions').reply(200, [{ ...here, lastActiveAt: new Date().toISOString() }]);
      renderWithProviders(<MyDevicesPage />);
      // Waited for by vitest's own waitFor: its polling does not run on the faked setInterval.
      await vi.waitFor(() => screen.getByText(/Dernière activité/));
      const before = screen.getByText(/Dernière activité/).textContent;

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5 * 60_000);
      });

      expect(screen.getByText(/Dernière activité/).textContent).not.toBe(before);
      expect(screen.getByText(/Dernière activité/).textContent).toMatch(/5\s?min/);
    } finally {
      vi.useRealTimers();
    }
  });
});
