import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, type ISupplier } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { SupplierListPage } from './supplier-list-page';

/**
 * The suppliers screen.
 *
 *   1. **A foreman reads, with no actions.**
 *   2. **A new supplier is sent clean** — blanks as `null`.
 *   3. **A tax id already taken lands under its field.**
 */

let granted = new Set<Permission>(Object.values(Permission));
vi.mock('@/features/auth', () => ({
  Can: ({ permission, children }: { permission: Permission; children: React.ReactNode }) =>
    granted.has(permission) ? children : null,
  usePermission: (permission: Permission) => granted.has(permission),
}));

const quarry: ISupplier = {
  id: 's-1',
  organizationId: 'org-1',
  name: 'Carrière Ben Arous',
  taxId: '1234567A/M/000',
  phone: '+216 71 000 000',
  email: null,
  address: 'Route de Zaghouan',
  notes: null,
};

let mock: MockAdapter;

beforeEach(() => {
  granted = new Set(Object.values(Permission));
  mock = new MockAdapter(apiClient);
  mock.onGet(/\/suppliers/).reply(200, { items: [quarry], total: 1, page: 1, limit: 20 });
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

describe('SupplierListPage', () => {
  it('lists the suppliers with a number to dial, and actions for a manager', async () => {
    renderWithProviders(<SupplierListPage />);

    expect(await screen.findByText('Carrière Ben Arous')).toBeTruthy();
    expect(screen.getByRole('link', { name: /71 000 000/ }).getAttribute('href')).toBe('tel:+21671000000');
    expect(screen.getByRole('button', { name: 'Modifier Carrière Ben Arous' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Nouveau fournisseur' })).toBeTruthy();
  });

  it('gives a foreman the list without any action', async () => {
    granted = new Set([Permission.SUPPLIER_READ]);
    renderWithProviders(<SupplierListPage />);

    expect(await screen.findByText('Carrière Ben Arous')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Modifier|Supprimer|Nouveau/ })).toBeNull();
  });

  it('creates a supplier, blanks sent as null', async () => {
    mock.onPost('/suppliers').reply(201, quarry);
    renderWithProviders(<SupplierListPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Nouveau fournisseur' }));

    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: ' Ciments de Bizerte ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0].data as string)).toEqual({
      name: 'Ciments de Bizerte',
      taxId: null,
      phone: null,
      email: null,
      address: null,
      notes: null,
    });
  });

  it.each([
    ['perhaps recorded', 409, { message: 'x', errors: [{ field: 'request', code: 'request.errors.maybeRecorded', message: 'x' }] }],
    ['no answer', 503, undefined],
  ])('a new supplier, %s: said — neither a failure nor a tax id taken — and the list read again', async (_, status, body) => {
    mock.onPost('/suppliers').reply(status, body);
    renderWithProviders(<SupplierListPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Nouveau fournisseur' }));
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Ciments' } });
    const reads = mock.history.get.length;
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    const said = await screen.findByText(/c’est peut-être déjà enregistré/);
    // Beside the button that was pressed, not above a form longer than the screen.
    expect(document.querySelector('form')!.compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.queryByText(/a déjà ce matricule fiscal/)).toBeNull();
    await waitFor(() => expect(mock.history.get.length).toBeGreaterThan(reads));
  });

  it('shows a tax id already taken under its field', async () => {
    mock.onPatch('/suppliers/s-1').reply(409, {
      message: 'taken',
      errors: [{ field: 'taxId', code: 'form.errors.supplierTaxIdTaken', message: 'taken' }],
    });
    renderWithProviders(<SupplierListPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier Carrière Ben Arous' }));

    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    expect(await screen.findByText('Un autre fournisseur a déjà ce matricule fiscal.')).toBeTruthy();
  });
});
