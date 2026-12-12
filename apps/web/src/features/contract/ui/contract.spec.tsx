import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ContractItemOrigin,
  Permission,
  PlanNodeLevel,
  type IContractItem,
  type IQuantityEntry,
  type ITaskContractItem,
  PLAN_EDIT_ERRORS,
} from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { contractKeys } from '../api/contract.api';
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
/** Whether the account's own rights are read: until then the role's base profile answers. */
let grantRead = true;
vi.mock('@/features/auth', () => ({
  usePermission: (permission: Permission) => granted.has(permission),
  useAccessGrant: () => (grantRead ? {} : null),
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
  sectionId: null,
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
  plannedPkStartM: null,
  plannedPkEndM: null,
  dailyRate: null,
  done: 230,
  section: null,
  ownMeasure: false,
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
  corrections: 0,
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
  grantRead = true;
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
  it('budget:read taken away while open: the prices go at once — never shown even from the cache — and the schedule is read again', async () => {
    const view = renderWithProviders(<ContractItems worksiteId="ws-1" />);
    expect(await screen.findByText('Prix unitaire')).toBeTruthy();
    const reads = () => mock.history.get.filter((call) => call.url === '/worksites/ws-1/contract-items').length;
    expect(reads()).toBe(1);
    // The API, asked again, now withholds them; the screen must not wait for it to hide them.
    mock.onGet('/worksites/ws-1/contract-items').reply(() => new Promise(() => {}));
    granted.delete(Permission.BUDGET_READ);
    view.rerender(<ContractItems worksiteId="ws-1" />);
    expect(screen.queryByText('Prix unitaire')).toBeNull();
    expect(screen.queryByText(/DT|TND/)).toBeNull();
    expect(screen.getByText('Couche de base en grave concassée')).toBeTruthy();
    await waitFor(() => expect(reads()).toBe(2));
  });

  it('budget:read falling on a schedule without any price: nothing read again — there was nothing to take away', async () => {
    const reads = () => mock.history.get.filter((call) => call.url === '/worksites/ws-1/contract-items').length;
    mock.onGet('/worksites/ws-1/contract-items').reply(200, [unpriced]);
    const view = renderWithProviders(<ContractItems worksiteId="ws-1" />);
    expect(await screen.findByText('Couche de base en grave concassée')).toBeTruthy();
    granted.delete(Permission.BUDGET_READ);
    view.rerender(<ContractItems worksiteId="ws-1" />);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(reads()).toBe(1);
  });

  it('opened without budget:read on a copy cached while it was held: read again at once, its prices never drawn', async () => {
    const reads = () => mock.history.get.filter((call) => call.url === '/worksites/ws-1/contract-items').length;
    granted = new Set([Permission.CONTRACT_READ]);
    mock.onGet('/worksites/ws-1/contract-items').reply(() => new Promise(() => {}));
    const view = renderWithProviders(<p>avant</p>);
    view.queryClient.setQueryDefaults(contractKeys.items('ws-1'), { staleTime: Infinity });
    view.queryClient.setQueryData(contractKeys.items('ws-1'), [item]);
    view.rerender(<ContractItems worksiteId="ws-1" />);
    expect(screen.getByText('Couche de base en grave concassée')).toBeTruthy();
    expect(screen.queryByText('Prix unitaire')).toBeNull();
    expect(screen.queryByText(/DT|TND/)).toBeNull();
    await waitFor(() => expect(reads()).toBe(1));
  });

  it('the account’s rights not read yet — the role’s guess holding budget:read: no price drawn, nothing read again; the real answer shows them', async () => {
    grantRead = false;
    const view = renderWithProviders(<ContractItems worksiteId="ws-1" />);
    expect(await screen.findByText('Couche de base en grave concassée')).toBeTruthy();
    expect(screen.queryByText('Prix unitaire')).toBeNull();
    expect(screen.queryByText(/DT|TND/)).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(mock.history.get.filter((call) => call.url === '/worksites/ws-1/contract-items')).toHaveLength(1);
    grantRead = true;
    view.rerender(<ContractItems worksiteId="ws-1" />);
    expect(screen.getByText('Prix unitaire')).toBeTruthy();
  });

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
    fireEvent.change(screen.getByLabelText(/Prix unitaire/), { target: { value: '1.250' } });
    expect((screen.getByRole('button', { name: 'Enregistrer' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /1\sdinar 250\smillimes/ }));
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

describe('ItemDialog before the account’s rights are read', () => {
  it('neither asks for a price nor sends one on the role’s guess alone', async () => {
    grantRead = false;
    mock.onPost('/worksites/ws-1/contract-items').reply(201, item);
    renderWithProviders(<ContractItems worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ajouter un article' }));
    expect(screen.queryByLabelText(/Prix unitaire/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/^N°/), { target: { value: '4.1' } });
    fireEvent.change(screen.getByLabelText(/^Unité/), { target: { value: 'm2' } });
    fireEvent.change(screen.getByLabelText(/Qté au marché/), { target: { value: '12,5' } });
    fireEvent.change(screen.getByLabelText(/^Désignation/), { target: { value: 'Imprégnation' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0]!.data as string)).not.toHaveProperty('unitPrice');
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

  it('names a task’s own quantity as such — never its inner number — in its shares, its entries and the choice to record on', async () => {
    const own = { ...share, number: 'task:0b6f3a2e-6c1d-4c5e-9a1b-2f3e4d5c6b7a', label: 'Curage', unit: 'ml', ownMeasure: true };
    mock.onGet('/worksite-tasks/t-1/contract-items').reply(200, [own]);
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);
    expect((await screen.findAllByText('Quantité de la tâche')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/task:/)).toBeNull();
    expect(document.body.textContent).not.toContain('task:');
  });

  it('lists the tasks under their phase, each named by the rest of its path (#315)', async () => {
    mock.onGet('/worksites/ws-1/plan').reply(200, {
      tasks: [task('p', 'Chaussée', [task('t-1', 'Couche de base'), task('t-2', 'Revêtement')]), task('q', 'Réception', [task('t-3', 'Essais')])],
    });
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);

    const picker = await screen.findByLabelText('Tâche');
    const groups = within(picker).getAllByRole('group');
    expect(groups.map((group) => group.getAttribute('label'))).toEqual(['Chaussée', 'Réception']);
    // The phase is the heading: not repeated in the line.
    expect(within(groups[0]!).getAllByRole('option').map((option) => option.textContent?.replace(/[\u2068\u2069]/g, ''))).toEqual([
      'Couche de base · 12 %',
      'Revêtement · 12 %',
    ]);
  });

  it('keeps a share’s planned stretch when the list is saved again, and sends the one typed', async () => {
    mock.onGet('/worksite-tasks/t-1/contract-items').reply(200, [{ ...share, plannedPkStartM: 0, plannedPkEndM: 2400 }]);
    mock.onPut('/worksite-tasks/t-1/contract-items').reply(200, [share]);
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Relier des articles' }));
    const dialog = await screen.findByRole('dialog');

    const start = (await within(dialog).findByLabelText('PK début prévu')) as HTMLInputElement;
    const end = within(dialog).getByLabelText('PK fin prévu') as HTMLInputElement;
    expect([start.value, end.value]).toEqual(['0+000', '2+400']);

    // Backwards: refused before it is sent.
    fireEvent.change(end, { target: { value: '0+000' } });
    fireEvent.change(start, { target: { value: '1+000' } });
    const save = within(dialog).getByRole('button', { name: 'Enregistrer' });
    expect(save.hasAttribute('disabled')).toBe(true);

    fireEvent.change(start, { target: { value: '0+000' } });
    fireEvent.change(end, { target: { value: '2+000' } });
    fireEvent.click(save);

    await waitFor(() => expect(mock.history.put).toHaveLength(1));
    expect(JSON.parse(mock.history.put[0]!.data as string)).toEqual({
      items: [{ contractItemId: 'ci-1', plannedQuantity: 200, plannedPkStartM: 0, plannedPkEndM: 2000, dailyRate: null }],
    });
  });

  it('says why a task marked done refuses its items (409 taskDone): reopen it first', async () => {
    mock.onGet('/worksite-tasks/t-1/contract-items').reply(200, [share]);
    mock.onPut('/worksite-tasks/t-1/contract-items').reply(409, {
      message: 'x',
      errors: [{ field: 'items', code: PLAN_EDIT_ERRORS.taskDone, message: 'x' }],
    });
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Relier des articles' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Enregistrer' }));
    expect(await within(dialog).findByText('Cette tâche est cochée faite : rouvrez-la avant de changer sa quantité ou ses articles.')).toBeTruthy();
  });

  it('keeps a crew’s rate when the list is saved again, and refuses one of 0', async () => {
    mock.onGet('/worksite-tasks/t-1/contract-items').reply(200, [{ ...share, dailyRate: 25.5 }]);
    mock.onPut('/worksite-tasks/t-1/contract-items').reply(200, [share]);
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Relier des articles' }));
    const dialog = await screen.findByRole('dialog');

    const rate = (await within(dialog).findByLabelText('Cadence (m3/jour)')) as HTMLInputElement;
    expect(rate.value).toBe('25.5');
    const save = within(dialog).getByRole('button', { name: 'Enregistrer' });
    fireEvent.change(rate, { target: { value: '0' } });
    expect(save.hasAttribute('disabled')).toBe(true);

    fireEvent.change(rate, { target: { value: '40,25' } });
    fireEvent.click(save);
    await waitFor(() => expect(mock.history.put).toHaveLength(1));
    expect(JSON.parse(mock.history.put[0]!.data as string).items[0]).toMatchObject({ contractItemId: 'ci-1', dailyRate: 40.25 });
  });

  it('says how long the task takes at its rates, and when that is longer than planned', async () => {
    mock.onGet('/worksites/ws-1/plan').reply(200, {
      tasks: [task('p', 'Chaussée', [{ ...task('t-1', 'Couche de base'), plannedStart: '2026-12-01', plannedEnd: '2026-12-05' }])],
    });
    // 200 m3 at 25 a day: 8 days, against 5 planned.
    mock.onGet('/worksite-tasks/t-1/contract-items').reply(200, [{ ...share, dailyRate: 25 }]);
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);

    expect(await screen.findByText('8 jours selon les cadences')).toBeTruthy();
    expect(screen.getByText(/Le planning en prévoit 5/)).toBeTruthy();
    expect(screen.getByText('Plus long que prévu')).toBeTruthy();
  });

  it('says nothing of a duration when no share has a rate', async () => {
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);
    await screen.findByText('230 / 200 m3');
    expect(screen.queryByText(/selon les cadences/)).toBeNull();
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

  describe('an entry sent with no answer may be recorded', () => {
    const URL = '/task-contract-items/s-1/quantities';
    const amount = () => screen.getByLabelText(/Quantité \(m3\)/) as HTMLInputElement;
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    const sent = () => mock.history.post.map((call) => JSON.parse(call.data as string) as { clientId: string; quantity: number });
    const closed = () => [amount(), screen.getByLabelText('PK début'), screen.getByLabelText('Note'), screen.getByLabelText('Tâche')].map((field) => field.matches(':disabled'));
    const record = async ({ online = true } = {}) => {
      renderWithProviders(<TaskQuantities worksiteId="ws-1" />);
      await screen.findByLabelText(/Quantité \(m3\)/);
      fireEvent.change(amount(), { target: { value: '45,5' } });
      onlineManager.setOnline(online);
      press('Enregistrer la quantité');
    };

    it.each([
      ['the network cut', (on: ReturnType<typeof mock.onPost>) => on.networkErrorOnce()],
      ['a 500', (on: ReturnType<typeof mock.onPost>) => on.replyOnce(500, {})],
      ['a 408', (on: ReturnType<typeof mock.onPost>) => on.replyOnce(408)],
    ])('%s: held with its task, and goes again as it was, under the same key', async (_, fail) => {
      fail(mock.onPost(URL)).onPost(URL).reply(201, entry);
      await record();
      expect(await screen.findByText(/Renvoyez-la telle quelle, elle ne sera comptée qu.une fois/)).toBeTruthy();
      expect(screen.queryByText(/enregistrement a échoué/)).toBeNull();
      expect(closed()).toEqual([true, true, true, true]);

      press('Renvoyer');
      // Beside the button, where the press was — not above the fields, out of sight on a phone.
      const recorded = await screen.findByText('Quantité enregistrée.');
      expect(amount().compareDocumentPosition(recorded) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(sent()[0]!.clientId).toMatch(/^[0-9a-f-]{36}$/);
      expect(sent()[1]).toEqual(sent()[0]);
      expect(closed()).toEqual([false, false, false, false]);

      // Recorded: the next entry is another one, under a new key.
      fireEvent.change(amount(), { target: { value: '45,5' } });
      press('Enregistrer la quantité');
      await waitFor(() => expect(sent()).toHaveLength(3));
      expect(sent()[2]!.clientId).not.toBe(sent()[0]!.clientId);
    });

    it('a refusal of the second send says nothing of the first: still held, one message that says what to do', async () => {
      mock.onPost(URL).networkErrorOnce().onPost(URL).reply(400, { statusCode: 400, message: 'x', errors: [] });
      await record();
      await screen.findByText(/peut-être été enregistrée/);
      press('Renvoyer');
      expect(await screen.findByText(/Abandonnez, puis regardez les saisies/)).toBeTruthy();
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(amount().matches(':disabled')).toBe(true);
    });

    it('given up only after a question: emptied, and the quantities read again', async () => {
      mock.onPost(URL).networkError();
      await record();
      await screen.findByText(/peut-être été enregistrée/);
      const reads = mock.history.get.length;
      press('Abandonner');
      const question = () => within(screen.getByRole('dialog', { name: 'Abandonner cette quantité ?' }));
      fireEvent.click(question().getAllByRole('button', { name: 'Revenir à la saisie' }).at(-1)!);
      expect(amount().value).toBe('45,5');
      press('Abandonner');
      fireEvent.click(question().getByRole('button', { name: 'Abandonner' }));
      await waitFor(() => expect(amount().value).toBe(''));
      expect(screen.queryByText(/peut-être été enregistrée/)).toBeNull();
      expect(closed()).toEqual([false, false, false, false]);
      await waitFor(() => expect(mock.history.get.length).toBeGreaterThan(reads));
      expect(sent()).toHaveLength(1);
    });

    it('a key refused (409): sent again under a new one', async () => {
      mock
        .onPost(URL)
        .networkErrorOnce()
        .onPost(URL)
        .replyOnce(409, { statusCode: 409, message: 'x', errors: [{ field: 'clientId', code: 'quantities.errors.clientIdTaken', message: 'x' }] })
        .onPost(URL)
        .reply(201, entry);
      await record();
      await screen.findByText(/peut-être été enregistrée/);
      press('Renvoyer');
      expect(await screen.findByText(/sa clé servait déjà à une autre/)).toBeTruthy();
      press('Enregistrer la quantité');
      await waitFor(() => expect(sent()).toHaveLength(3));
      expect(sent()[2]!.clientId).not.toBe(sent()[0]!.clientId);
    });

    it('waiting for the network, taken back: the entry opens as typed, and nothing ever leaves', async () => {
      mock.onPost(URL).reply(201, entry);
      try {
        await record({ online: false });
        fireEvent.click(await screen.findByRole('button', { name: 'Annuler' }));
        await waitFor(() => expect(amount().matches(':disabled')).toBe(false));
        expect(amount().value).toBe('45,5');
      } finally {
        await act(async () => onlineManager.setOnline(true));
      }
      expect(sent()).toHaveLength(0);
    });
  });

  it('says a refusal of the entry itself as before, not as a lost answer', async () => {
    mock.onPost('/task-contract-items/s-1/quantities').reply(400, { statusCode: 400, message: 'x', errors: [] });
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);
    fireEvent.change(await screen.findByLabelText(/Quantité \(m3\)/), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la quantité' }));
    expect(await screen.findByText(/enregistrement a échoué/)).toBeTruthy();
    expect(screen.queryByText(/peut-être été enregistrée/)).toBeNull();
  });

  it('closes the entry while it goes, and opens it again', async () => {
    let answer = () => {};
    mock.onPost('/task-contract-items/s-1/quantities').reply(() => new Promise((resolve) => (answer = () => resolve([201, entry]))));
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);
    const amount = await screen.findByLabelText(/Quantité \(m3\)/);
    fireEvent.change(amount, { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la quantité' }));
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect([amount, screen.getByLabelText('PK début'), screen.getByLabelText('Note')].map((field) => field.matches(':disabled'))).toEqual([true, true, true]);
    await act(async () => answer());
    await screen.findByText('Quantité enregistrée.');
    expect(amount.matches(':disabled')).toBe(false);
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

  it('corrects an entry with its reason, 0 cancelling it, and lists what it said before', async () => {
    mock.onGet('/quantity-entries/q-1/corrections').reply(200, [
      {
        id: 'c-1',
        quantityEntryId: 'q-1',
        correctedById: 'u-2',
        correctedByLabel: 'chef@ex.tn',
        previous: { doneOn: '2026-12-03', quantity: 250, pkStartM: null, pkEndM: null },
        doneOn: '2026-12-03',
        quantity: 230,
        pkStartM: 1200,
        pkEndM: 1650,
        reason: 'Erreur de frappe',
        // Half past midnight in Tunis: the 5th there, still the 4th in UTC.
        createdAt: '2026-12-04T23:30:00.000Z',
      },
    ]);
    mock.onPost('/quantity-entries/q-1/corrections').reply(201, { ...entry, quantity: 0, corrections: 2 });
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Corriger' }));

    const dialog = await screen.findByRole('dialog');
    expect((await within(dialog).findByText(/Erreur de frappe/)).textContent).toMatch(/^5 déc\. 2026 · chef@ex\.tn/);
    const save = within(dialog).getByRole('button', { name: 'Enregistrer la correction' });
    fireEvent.change(within(dialog).getByLabelText(/Quantité \(m3\)/), { target: { value: '0' } });
    // A correction says why.
    expect(save.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/^Motif/), { target: { value: 'Doublon' } });
    fireEvent.click(save);

    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0]!.data as string)).toEqual({
      doneOn: '2026-12-03',
      quantity: 0,
      pkStartM: 1200,
      pkEndM: 1650,
      reason: 'Doublon',
    });
  });

  it('shows a cancelled entry struck through, and offers no correction without quantity:correct', async () => {
    granted = new Set([Permission.CONTRACT_READ, Permission.QUANTITY_RECORD]);
    mock.onGet(/\/worksites\/ws-1\/quantities/).reply(200, [{ ...entry, quantity: 0, corrections: 1 }]);
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);

    expect(await screen.findByText('Annulée')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Corriger' })).toBeNull();
  });

  it('offers no entry to whoever may not record, nor linking to whoever may not manage', async () => {
    granted = new Set([Permission.CONTRACT_READ]);
    renderWithProviders(<TaskQuantities worksiteId="ws-1" />);
    expect(await screen.findByText('Au-delà du prévu')).toBeTruthy();
    expect(screen.queryByText('Quantité du jour')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Relier des articles' })).toBeNull();
  });
});
