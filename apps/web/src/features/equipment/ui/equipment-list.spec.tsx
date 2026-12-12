import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AcquisitionMethod,
  EquipmentStatus,
  Permission,
  type IEquipment,
} from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { CATALOG } from '@/test/equipment-catalog';
import { manyOf, replyByPage } from '@/test/pages';
import { renderWithProviders } from '@/test/render';
import { EquipmentDetailPage } from './equipment-detail-page';
import { EquipmentListPage } from './equipment-list-page';
import { EquipmentList } from './equipment-table';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

let granted = new Set<Permission>(Object.values(Permission));
vi.mock('@/features/auth', () => ({
  Can: ({
    permission,
    children,
  }: {
    permission: Permission | Permission[];
    children: React.ReactNode;
  }) =>
    (Array.isArray(permission) ? permission : [permission]).every((p) => granted.has(p))
      ? children
      : null,
  usePermission: (permission: Permission) => granted.has(permission),
  useEveryPermission: (permissions: Permission[]) => permissions.every((p) => granted.has(p)),
  usePermissionEverywhere: (permission: Permission) => granted.has(permission),
}));

const roller: IEquipment = {
  id: 'eq-1',
  organizationId: 'org-1',
  typeId: 'tandem_roller',
  designation: 'Compacteur HAMM HD12',
  fleetNumber: 'CP-03',
  brand: null,
  model: null,
  serialNumber: null,
  registrationNumber: null,
  manufactureYear: null,
  status: EquipmentStatus.UNDER_MAINTENANCE,
  acquisitionMethod: AcquisitionMethod.CASH_PURCHASE,
  acquisitionDate: '2026-01-01',
  supplier: null,
  contractEndDate: null,
  disposalDate: null,
  notes: null,
  purchasePrice: 219000000,
  dailyCost: 120000,
  depreciationEndDate: '2030-12-31',
};

let mock: MockAdapter;

function listBody(items: IEquipment[]) {
  return { items, total: items.length, page: 1, limit: 20 };
}

/** The catalog always answers; everything else answers `status` and `body`. */
function mockReply(status: number, body?: unknown): void {
  mock.reset();
  mock.onGet('/equipment-catalog').reply(200, CATALOG);
  mock.onAny().reply(status, body);
}

beforeEach(() => {
  granted = new Set(Object.values(Permission));
  mock = new MockAdapter(apiClient);
  mockReply(200, listBody([roller]));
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

describe('EquipmentList', () => {
  it('names the type from the catalog, the status, and today’s cost for whoever reads budgets', async () => {
    renderWithProviders(<EquipmentList equipment={[roller]} onEdit={() => {}} />);

    expect((await screen.findAllByText('Compacteur tandem')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('En maintenance').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/120,00/).length).toBeGreaterThan(0);
  });

  it('gives a foreman neither the money nor the actions', () => {
    granted = new Set([Permission.EQUIPMENT_READ]);
    renderWithProviders(<EquipmentList equipment={[roller]} onEdit={() => {}} />);

    expect(screen.queryByText('Coût / jour')).toBeNull();
    expect(screen.queryByText(/120,00/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Modifier/ })).toBeNull();
  });

  it('says a bought machine’s price is still to set, rather than a cost of 0', () => {
    renderWithProviders(
      <EquipmentList
        equipment={[{ ...roller, acquisitionMethod: AcquisitionMethod.CASH_PURCHASE, purchasePrice: null, dailyCost: 0 }]}
        onEdit={() => {}}
      />,
    );
    expect(screen.getAllByText('Prix à saisir').length).toBeGreaterThan(0);
  });

  it('gives the fleet to equipment:manage alone — the money is the form’s concern, not the actions’', () => {
    granted = new Set([Permission.EQUIPMENT_READ, Permission.EQUIPMENT_MANAGE]);
    renderWithProviders(<EquipmentList equipment={[roller]} onEdit={() => {}} />);

    expect(screen.getAllByRole('button', { name: /Modifier/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /Supprimer/ }).length).toBeGreaterThan(0);
  });

  it('deletes once confirmed, pointing a sold machine to "Retiré" instead', async () => {
    renderWithProviders(<EquipmentList equipment={[roller]} onEdit={() => {}} />);
    mockReply(204);

    fireEvent.click(screen.getAllByRole('button', { name: /Supprimer Compacteur HAMM HD12/ })[0]);
    expect(screen.getAllByText(/passez plutôt son statut à « Retiré »/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Supprimer le matériel' })[0]);

    await waitFor(() => {
      expect(mock.history.delete[0]?.url).toMatch(/\/equipment\/eq-1$/);
    });
  });

  it('calls onEdit with the machine', () => {
    const onEdit = vi.fn();
    renderWithProviders(<EquipmentList equipment={[roller]} onEdit={onEdit} />);

    fireEvent.click(screen.getAllByRole('button', { name: /Modifier Compacteur HAMM HD12/ })[0]);

    expect(onEdit).toHaveBeenCalledWith(roller);
  });
});

describe('EquipmentListPage', () => {
  it('lists the fleet with its count', async () => {
    renderWithProviders(<EquipmentListPage />);

    expect(await screen.findAllByText('Compacteur HAMM HD12')).not.toHaveLength(0);
    expect(screen.getByText('1')).toBeTruthy();
  });

  it('sends the category and the status to the server', async () => {
    renderWithProviders(<EquipmentListPage />);
    await screen.findAllByText('Compacteur HAMM HD12');
    await screen.findByRole('option', { name: 'Compactage' });

    const outside = (label: string) =>
      screen.getAllByLabelText(label).find((element) => element.closest('dialog') === null) as HTMLElement;
    fireEvent.change(outside('Catégorie'), { target: { value: 'compaction' } });
    fireEvent.change(outside('Statut'), { target: { value: EquipmentStatus.RETIRED } });

    await waitFor(() => {
      const asked = mock.history.get.map((request) => String(request.url));
      expect(asked.some((url) => url.includes('category=compaction') && url.includes('status=retired'))).toBe(
        true,
      );
    });
  });

  it('says "aucun matériel" when the fleet is empty, and "no result" under a search', async () => {
    mockReply(200, listBody([]));
    renderWithProviders(<EquipmentListPage />);

    expect(await screen.findByText('Aucun matériel')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Rechercher'), { target: { value: 'volvo' } });
    expect(await screen.findByText('Aucun matériel ne correspond')).toBeTruthy();
  });

  it('reports a failed load', async () => {
    mockReply(500, { message: 'Base injoignable' });
    renderWithProviders(<EquipmentListPage />);

    expect(await screen.findByText(/Base injoignable/)).toBeTruthy();
  });

  it('opens a machine’s own page to edit it or plan it — no more drawer for either', async () => {
    push.mockReset();
    renderWithProviders(<EquipmentListPage />);
    fireEvent.click((await screen.findAllByRole('button', { name: /Modifier Compacteur HAMM HD12/ }))[0]!);
    expect(push).toHaveBeenLastCalledWith('/settings/equipment/eq-1');
    fireEvent.click(screen.getAllByRole('button', { name: /Planning de Compacteur HAMM HD12|Planning/ })[0]!);
    expect(push).toHaveBeenCalledTimes(2);
    expect([...document.querySelectorAll('dialog')].every((dialog) => !dialog.open)).toBe(true);
  });

  it('opens the create drawer', async () => {
    renderWithProviders(<EquipmentListPage />);
    await screen.findAllByText('Compacteur HAMM HD12');

    fireEvent.click(screen.getByRole('button', { name: 'Nouveau matériel' }));

    expect(await screen.findByText('Ajouter un matériel')).toBeTruthy();
  });
});

describe('EquipmentDetailPage', () => {
  it('shows the machine’s form and its planning on one page', async () => {
    mock.reset();
    mock.onGet('/equipment-catalog').reply(200, CATALOG);
    mock.onGet('/equipment/eq-1').reply(200, roller);
    mock.onGet(/\/equipment-assignments/).reply(200, { items: [], total: 0, page: 1, limit: 20 });
    renderWithProviders(<EquipmentDetailPage id="eq-1" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Compacteur HAMM HD12' })).toBeTruthy();
    expect(await screen.findByDisplayValue('Compacteur HAMM HD12')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Affectations' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Matériel/ }).getAttribute('href')).toBe('/settings/equipment');
  });

  it('reads the machine without its form, without equipment:manage', async () => {
    granted = new Set([Permission.EQUIPMENT_READ]);
    mock.reset();
    mock.onGet('/equipment-catalog').reply(200, CATALOG);
    mock.onGet('/equipment/eq-1').reply(200, roller);
    mock.onGet(/\/equipment-assignments/).reply(200, { items: [], total: 0, page: 1, limit: 20 });
    renderWithProviders(<EquipmentDetailPage id="eq-1" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Compacteur HAMM HD12' })).toBeTruthy();
    expect(screen.queryByDisplayValue('Compacteur HAMM HD12')).toBeNull();
  });

  it('says a machine gone, rather than an error', async () => {
    mock.reset();
    mock.onGet('/equipment/eq-9').reply(404, { message: 'Not found' });
    renderWithProviders(<EquipmentDetailPage id="eq-9" />);
    expect(await screen.findByText(/n’existe plus/)).toBeTruthy();
  });
});

describe('past the first twenty', () => {
  it('shows the twenty-first, with the search kept', async () => {
    const rows = manyOf(21, (n) => ({ ...roller, id: `e-${n}`, designation: `Engin ${n}` }));
    mock.reset();
    mock.onGet('/equipment-catalog').reply(200, CATALOG);
    replyByPage(mock, '/equipment', () => rows);
    renderWithProviders(<EquipmentListPage />);

    expect(await screen.findByText('20 sur 21')).toBeTruthy();
    expect(screen.queryAllByText('Engin 21')).toHaveLength(0);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'a' } });
    await waitFor(() => expect(mock.history.get.at(-1)?.url).toBe('/equipment?search=a'));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Voir plus' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Voir plus' }));

    expect((await screen.findAllByText('Engin 21')).length).toBeGreaterThan(0);
    expect(mock.history.get.filter((request) => request.url?.startsWith('/equipment?')).at(-1)?.url).toContain('search=a');
    expect(mock.history.get.filter((request) => request.url?.includes('page=2'))).toHaveLength(1);
    expect(screen.getByText('21 sur 21')).toBeTruthy();
  });
});
