import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, type IOrganization } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { OrganizationPage } from './organization-page';

let granted = new Set<Permission>([Permission.ORGANIZATION_READ, Permission.ORGANIZATION_MANAGE]);
vi.mock('@/features/auth', () => ({ useAccessSettled: () => true, usePermission: (permission: Permission) => granted.has(permission) }));

const ORG: IOrganization = {
  id: 'org',
  name: 'ELLOUZE construction',
  currency: 'TND',
  legalName: null,
  taxId: null,
  address: 'Sfax',
  phone: null,
  email: null,
  assistant: { enabled: false, since: null, by: null },
};

let api: MockAdapter;
beforeEach(() => {
  granted = new Set([Permission.ORGANIZATION_READ, Permission.ORGANIZATION_MANAGE]);
  api = new MockAdapter(apiClient);
  api.onGet('/organization').reply(200, ORG);
  api.onGet('/organization/assistant/history').reply(200, []);
  api.onGet('/organization/storage').reply(200, { usedBytes: 0, limitBytes: 500 * 1024 * 1024, level: 'ok' });
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  api.restore();
  cleanup();
});

describe('OrganizationPage', () => {
  it('changes the company’s facts — an emptied field is cleared — and shows the currency fixed', async () => {
    api.onPatch('/organization').reply(200, { ...ORG, legalName: 'ELLOUZE SARL', address: null });
    renderWithProviders(<OrganizationPage />);

    fireEvent.change(await screen.findByLabelText('Raison sociale'), { target: { value: ' ELLOUZE SARL ' } });
    fireEvent.change(screen.getByLabelText('Adresse'), { target: { value: '' } });
    expect((screen.getByLabelText('Devise') as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(api.history.patch).toHaveLength(1));
    expect(JSON.parse(api.history.patch[0]?.data as string)).toEqual({
      name: 'ELLOUZE construction',
      legalName: 'ELLOUZE SARL',
      taxId: null,
      address: null,
      phone: null,
      email: null,
    });
    expect(await screen.findByText('Enregistré.')).toBeTruthy();
  });

  it('turns the assistant on only once the consent is read and accepted', async () => {
    api.onPut('/organization/assistant').reply(200, {
      ...ORG,
      assistant: { enabled: true, since: '2026-12-05T09:00:00.000Z', by: 'Abdellatif E.' },
    });
    renderWithProviders(<OrganizationPage />);

    fireEvent.click(await screen.findByRole('button', { name: "Activer l'assistant" }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/jamais la paie/)).toBeTruthy();
    const confirm = within(dialog).getByRole('button', { name: "Activer l'assistant" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(within(dialog).getByLabelText(/J'ai lu/));
    fireEvent.click(confirm);

    await waitFor(() => expect(api.history.put).toHaveLength(1));
    expect(JSON.parse(api.history.put[0]?.data as string)).toEqual({ enabled: true });
    expect(await screen.findByText(/Activé par Abdellatif E\./)).toBeTruthy();
  });

  it('turns it off at once, and shows who did what', async () => {
    api.onGet('/organization').reply(200, {
      ...ORG,
      assistant: { enabled: true, since: '2026-12-05T09:00:00.000Z', by: 'A' },
    });
    api.onGet('/organization/assistant/history').reply(200, [
      { id: 'c1', enabled: true, at: '2026-12-05T09:00:00.000Z', by: 'A' },
    ]);
    api.onPut('/organization/assistant').reply(200, ORG);
    renderWithProviders(<OrganizationPage />);

    expect(await screen.findByText('Historique')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Désactiver' }));
    await waitFor(() => expect(JSON.parse(api.history.put[0]?.data as string)).toEqual({ enabled: false }));
  });

  it('only shows the company to whoever may not manage it', async () => {
    granted = new Set([Permission.ORGANIZATION_READ]);
    renderWithProviders(<OrganizationPage />);

    expect(((await screen.findByLabelText('Nom')) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
    expect(screen.queryByRole('button', { name: "Activer l'assistant" })).toBeNull();
    expect(screen.queryByText('Espace de fichiers')).toBeNull();
  });

  it('says so when the company cannot be read', async () => {
    api.onGet('/organization').reply(500);
    renderWithProviders(<OrganizationPage />);
    expect(await screen.findByText("Impossible de charger l'entreprise.")).toBeTruthy();
  });
});
