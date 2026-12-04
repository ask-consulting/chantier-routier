import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { CompanySwitcher } from './company-switcher';

const fetchMyAccounts = vi.hoisted(() => vi.fn());
vi.mock('../api/auth.api', () => ({ fetchMyAccounts }));
const switchAccount = vi.hoisted(() => vi.fn(async (_id: string) => {}));
vi.mock('../model/session-provider', () => ({ useSession: () => ({ switchAccount }) }));

const A = { accountId: 'a', organizationId: 'org-a', organizationName: 'Batimed', role: 'foreman', externalRole: null, current: true };
const B = { accountId: 'b', organizationId: 'org-b', organizationName: 'Travaux du Sud', role: 'worker', externalRole: null, current: false };

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => cleanup());

describe('CompanySwitcher', () => {
  it('shows nothing to a person with one company', async () => {
    fetchMyAccounts.mockResolvedValue([A]);
    const { container } = renderWithProviders(<CompanySwitcher />);

    await waitFor(() => expect(fetchMyAccounts).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('lists the companies, the current one marked, and moves the session on a choice', async () => {
    fetchMyAccounts.mockResolvedValue([A, B]);
    renderWithProviders(<CompanySwitcher />);

    expect(await screen.findByText('Travaux du Sud')).toBeTruthy();
    expect(screen.getByText('Actuelle')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Passer' }));

    await waitFor(() => expect(switchAccount).toHaveBeenCalledWith('b'));
  });

  it('says a failed switch, and reads the list again', async () => {
    fetchMyAccounts.mockResolvedValue([A, B]);
    switchAccount.mockRejectedValueOnce(new Error('404'));
    renderWithProviders(<CompanySwitcher />);

    fireEvent.click(await screen.findByRole('button', { name: 'Passer' }));

    expect(await screen.findByText('Le changement d’entreprise a échoué. Réessayez.')).toBeTruthy();
    await waitFor(() => expect(fetchMyAccounts).toHaveBeenCalledTimes(2));
  });
});
