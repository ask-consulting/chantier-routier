import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, type ISupplier } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { manyOf, replyByPage } from '@/test/pages';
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

  describe('« Enregistrer » pressed again after a lost answer', () => {
    const ciments = { ...quarry, id: 's-9', name: 'Ciments', taxId: '7654321B/P/000', phone: null };
    const kept = (...items: ISupplier[]) => {
      mock.resetHandlers();
      mock.onGet(/\/suppliers/).reply(200, { items, total: items.length, page: 1, limit: 20 });
      mock.onPost('/suppliers').networkErrorOnce().onPost('/suppliers').reply(201, ciments);
    };
    const lose = async (taxId = '') => {
      renderWithProviders(<SupplierListPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Nouveau fournisseur' }));
      fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Ciments' } });
      fireEvent.change(screen.getByLabelText('Matricule fiscal'), { target: { value: taxId } });
      fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
      await screen.findByText(/c’est peut-être déjà enregistré/);
      // Typed over: still not known.
      fireEvent.change(screen.getByLabelText('Adresse'), { target: { value: 'Sfax' } });
      expect(screen.getByText(/c’est peut-être déjà enregistré/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    };

    it('in the list, its tax id written another way: not sent again, its sheet a press away', async () => {
      kept(quarry, ciments);
      await lose('7654321 b/p/000');
      expect(await screen.findByText(/Un fournisseur porte ce nom : .*Ciments/)).toBeTruthy();
      expect(mock.history.post).toHaveLength(1);
      fireEvent.click(screen.getByRole('button', { name: 'Ouvrir sa fiche' }));
      expect(await screen.findByText('Modifier le fournisseur')).toBeTruthy();
      expect((screen.getByLabelText('Nom') as HTMLInputElement).value).toBe('Ciments');
    });

    it('one of the same name with another tax id is another: sent', async () => {
      kept(quarry, ciments);
      await lose('1111111C/M/000');
      await waitFor(() => expect(mock.history.post).toHaveLength(2));
    });

    it('the same name, said to be another: sent', async () => {
      kept(quarry, ciments);
      await lose();
      fireEvent.click(await screen.findByRole('button', { name: 'En ajouter un autre' }));
      await waitFor(() => expect(mock.history.post).toHaveLength(2));
      await waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull());
    });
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

describe('past the first twenty', () => {
  it('shows the twenty-first, with the search kept', async () => {
    const rows = manyOf(21, (n) => ({ ...quarry, id: `s-${n}`, name: `Fournisseur ${n}` }));
    mock.reset();
    replyByPage(mock, '/suppliers', () => rows);
    renderWithProviders(<SupplierListPage />);

    expect(await screen.findByText('20 sur 21')).toBeTruthy();
    expect(screen.queryAllByText('Fournisseur 21')).toHaveLength(0);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'a' } });
    await waitFor(() => expect(mock.history.get.at(-1)?.url).toBe('/suppliers?search=a'));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Voir plus' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Voir plus' }));

    expect((await screen.findAllByText('Fournisseur 21')).length).toBeGreaterThan(0);
    expect(mock.history.get.filter((request) => request.url?.startsWith('/suppliers?')).at(-1)?.url).toContain('search=a');
    expect(mock.history.get.filter((request) => request.url?.includes('page=2'))).toHaveLength(1);
    expect(screen.getByText('21 sur 21')).toBeTruthy();
  });
});
