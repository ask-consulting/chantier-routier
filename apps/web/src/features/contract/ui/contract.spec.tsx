import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ContractItemOrigin,
  Permission,
  PlanNodeLevel,
  type IContractItem,
  type IQuantityEntry,
  type ITaskContractItem,
} from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { ContractItems } from './contract-items';
import { TaskQuantities } from './task-quantities';

/**
 * The schedule of items and the quantities done.
 *
 *   1. **A foreman reads quantities, never prices**: no price column, no action.
 *   2. **A change sends only what changed**: once measured, price and quantity are frozen.
 *   3. **The API's refusal is said in words.**
 *   4. **A quantity is recorded with its PK**, « 1+200 » read as 1200 m; a day not done yet is refused.
 *   5. **Going past what was planned shows, and stops nothing.**
 */

let granted = new Set<Permission>(Object.values(Permission));
vi.mock('@/features/auth', () => ({
  usePermission: (permission: Permission) => granted.has(permission),
}));

const item: IContractItem = {
  id: 'ci-1',
  worksiteId: 'ws-1',
  number: '3.2.1',
  label: 'Couche de base en grave concassée',
  unit: 'm3',
  unitPrice: 42_000,
  contractQuantity: 1850,
  contractValue: 77_700_000,
  origin: ContractItemOrigin.CONTRACT,
  position: 1,
  allocated: 1900,
  overAllocated: true,
  done: 230,
};
const { unitPrice: _price, contractValue: _value, ...unpriced } = item;
const share: ITaskContractItem = {
  id: 's-1',
  taskId: 't-1',
  contractItemId: 'ci-1',
  number: '3.2.1',
  label: item.label,
  unit: 'm3',
  plannedQuantity: 200,
  done: 230,
};
const entry: IQuantityEntry = {
  id: 'q-1',
  worksiteId: 'ws-1',
  taskId: 't-1',
  contractItemId: 'ci-1',
  taskContractItemId: 's-1',
  doneOn: '2026-12-03',
  quantity: 230,
  pkStartM: 1200,
  pkEndM: 1650,
  note: null,
  enteredById: 'u-1',
  createdAt: '2026-12-03T09:00:00.000Z',
};
const task = (id: string, label: string, children: unknown[] = []) => ({
  id,
  level: PlanNodeLevel.TASK,
  label,
  isControl: false,
  plannedStart: null,
  plannedEnd: null,
  progress: 12,
  children,
});

let mock: MockAdapter;

beforeEach(() => {
  granted = new Set(Object.values(Permission));
  mock = new MockAdapter(apiClient);
  mock.onGet('/worksites/ws-1/contract-items').reply(200, [item]);
  mock.onGet('/worksites/ws-1/plan').reply(200, { tasks: [task('p', 'Chaussée', [task('t-1', 'Couche de base')])] });
  mock.onGet('/worksite-tasks/t-1/contract-items').reply(200, [share]);
  mock.onGet(/\/worksites\/ws-1\/quantities/).reply(200, [entry]);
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

describe('ContractItems', () => {
  it('shows a foreman the quantities, no price and no action', async () => {
    granted = new Set([Permission.CONTRACT_READ]);
    mock.onGet('/worksites/ws-1/contract-items').reply(200, [unpriced]);
    renderWithProviders(<ContractItems worksiteId="ws-1" />);

    expect(await screen.findByText('Couche de base en grave concassée')).toBeTruthy();
    expect(screen.getByText('Plus que le marché')).toBeTruthy();
    expect(screen.queryByText('Prix unitaire')).toBeNull();
    expect(screen.queryByText(/DT|TND/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Modifier|Supprimer|Ajouter un article/ })).toBeNull();
  });

  it('sends only what changed, and says why the API refused', async () => {
    mock.onPatch('/contract-items/ci-1').reply(409, {
      message: 'x',
      errors: [{ field: 'unitPrice', code: 'form.errors.contractItemMeasured', message: 'x' }],
    });
    renderWithProviders(<ContractItems worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier l’article 3.2.1' }));
    fireEvent.change(screen.getByLabelText(/Qté au marché/), { target: { value: '2000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(JSON.parse(mock.history.patch[0]!.data as string)).toEqual({ contractQuantity: 2000 });
    expect(await screen.findByText(/Des quantités sont déjà saisies sur cet article/)).toBeTruthy();
  });

  it('adds an item with its price in the smallest unit', async () => {
    mock.onPost('/worksites/ws-1/contract-items').reply(201, item);
    renderWithProviders(<ContractItems worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ajouter un article' }));
    fireEvent.change(screen.getByLabelText(/^N°/), { target: { value: '4.1' } });
    fireEvent.change(screen.getByLabelText(/^Unité/), { target: { value: 'm2' } });
    fireEvent.change(screen.getByLabelText(/Qté au marché/), { target: { value: '12,5' } });
    fireEvent.change(screen.getByLabelText(/^Désignation/), { target: { value: 'Imprégnation' } });
    fireEvent.change(screen.getByLabelText(/Prix unitaire/), { target: { value: '1,250' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0]!.data as string)).toEqual({
      number: '4.1',
      label: 'Imprégnation',
      unit: 'm2',
      contractQuantity: 12.5,
      unitPrice: 1250,
    });
  });
});

describe('TaskQuantities', () => {
  it('shows what a task carries, past what was planned, and its entries with their PK', async () => {
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);

    expect(await screen.findByText('Au-delà du prévu')).toBeTruthy();
    expect(screen.getByText('230 / 200 m3')).toBeTruthy();
    const stretch = await screen.findByText('PK 1+200 → 1+650');
    expect(stretch.getAttribute('dir')).toBe('ltr');
  });

  it('records the day’s quantity, its PK read in metres', async () => {
    mock.onPost('/task-contract-items/s-1/quantities').reply(201, entry);
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);
    fireEvent.change(await screen.findByLabelText(/Quantité \(m3\)/), { target: { value: '45,5' } });
    fireEvent.change(screen.getByLabelText('PK début'), { target: { value: '1+650' } });
    fireEvent.change(screen.getByLabelText('PK fin'), { target: { value: '1+800' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la quantité' }));

    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0]!.data as string)).toMatchObject({
      quantity: 45.5,
      pkStartM: 1650,
      pkEndM: 1800,
      note: null,
    });
  });

  it('refuses a day not done yet, and a stretch with one end', async () => {
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);
    fireEvent.change(await screen.findByLabelText(/Quantité \(m3\)/), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText(/^Jour/), { target: { value: '2999-01-01' } });
    expect(screen.getByText('Pas encore fait : au plus tard demain.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enregistrer la quantité' }).hasAttribute('disabled')).toBe(true);

    fireEvent.change(screen.getByLabelText(/^Jour/), { target: { value: '2026-01-01' } });
    fireEvent.change(screen.getByLabelText('PK début'), { target: { value: '1+650' } });
    expect(screen.getByText('Un tronçon a deux bornes, ou aucune.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enregistrer la quantité' }).hasAttribute('disabled')).toBe(true);
  });

  it('offers no entry to whoever may not record, nor linking to whoever may not manage', async () => {
    granted = new Set([Permission.CONTRACT_READ]);
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);
    expect(await screen.findByText('Au-delà du prévu')).toBeTruthy();
    expect(screen.queryByText('Quantité du jour')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Relier des articles' })).toBeNull();
  });
});
