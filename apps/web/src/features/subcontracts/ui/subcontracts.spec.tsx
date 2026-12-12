import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, PlanNodeLevel, SUBCONTRACT_ERRORS, type ISubcontract, type IWorksiteTask } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { Subcontracts } from './subcontracts';

/**
 * The worksite's subcontracts (docs/35, step 3).
 *
 *   1. **Without the money, none of it** — no sum, no « paid ahead », no amendment asked.
 *   2. **With it, what is certified, paid and due**, and a payment ahead said as such.
 *   3. **A contract covers the lowest lines only**, in millimes and basis points.
 *   4. **A statement is based on the newest one read**; lower without a reason, nothing is sent.
 *   5. **Another statement in between is said**, and the history read again.
 */

let granted = new Set<Permission>(Object.values(Permission));
let asked: (string | undefined)[] = [];
vi.mock('@/features/auth', () => ({
  usePermission: (permission: Permission, worksiteId?: string) => {
    asked.push(worksiteId);
    return granted.has(permission);
  },
}));

const task = (id: string, label: string, progress: number, children: IWorksiteTask[] = []) =>
  ({ id, label, progress, children, level: PlanNodeLevel.TASK }) as unknown as IWorksiteTask;
const PLAN = [task('p', 'Chaussée', 50, [task('t-1', 'Bordures', 30), task('t-2', 'Trottoirs', 30)])];

const withoutMoney: ISubcontract = {
  id: 'sc-1',
  supplierId: 's-1',
  supplierName: 'Société Bordures du Sahel',
  label: 'Bordures PK 2+000 – 4+500',
  taskIds: ['t-1'],
  lastStatement: { percent: 60, on: '2026-12-01', byLabel: 'Sami Trabelsi' },
  version: 3,
};
const withMoney: ISubcontract = { ...withoutMoney, amount: 85_000_000, retentionRateBp: 500, certified: 51_000_000, retention: 2_550_000, paid: 50_000_000, due: -1_550_000 };
const STATEMENTS = [
  { id: 'st-2', percent: 60, on: '2026-12-01', reason: null, byLabel: 'Sami Trabelsi' },
  { id: 'st-1', percent: 20, on: '2026-11-01', reason: null, byLabel: null },
];

let api: MockAdapter;
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  granted = new Set(Object.values(Permission));
  asked = [];
  api = new MockAdapter(apiClient);
  api.onGet('/worksites/ws-1/subcontracts').reply(200, [withMoney]);
  api.onGet('/subcontracts/sc-1/statements').reply(200, STATEMENTS);
  api.onGet('/subcontracts/sc-1/amendments').reply(200, [
    { id: 'am-1', previousAmount: 80_000_000, amount: 85_000_000, reason: 'Plus-value bordures', at: '2026-11-20T10:00:00.000Z', byLabel: 'Leila Ben Ali' },
  ]);
  api.onGet(/\/suppliers/).reply(200, { items: [{ id: 's-1', name: 'Société Bordures du Sahel' }, { id: 's-8', name: 'Béton Sud', taxId: '1234567A' }, { id: 's-9', name: 'Béton Sud', taxId: null, phone: '74 000 000' }], total: 3, page: 1, limit: 1 });
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});

afterEach(() => {
  api.restore();
  cleanup();
});

const card = async () => (await screen.findByRole('heading', { name: 'Bordures PK 2+000 – 4+500' })).closest('div.flex.flex-col.gap-3') as HTMLElement;

describe('Subcontracts', () => {
  it('shows a foreman the contract and its percent — no sum, no sign of one, no amendment asked, no action', async () => {
    granted = new Set([Permission.PURCHASE_READ]);
    api.onGet('/worksites/ws-1/subcontracts').reply(200, [withoutMoney]);
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);

    expect(await screen.findByText(/Constaté à 60 %/)).toBeTruthy();
    expect(screen.getByText('Société Bordures du Sahel')).toBeTruthy();
    expect(screen.queryByText(/DT|TND|Payé|Dû à ce jour|Reste à engager|Retenue/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Nouveau contrat|Constater|Avenant/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Voir le détail' }));
    expect(await screen.findByText(/Compte supprimé/)).toBeTruthy();
    await settle();
    expect(screen.queryByText('Avenants')).toBeNull();
    expect(api.history.get.some((call) => call.url?.endsWith('/amendments'))).toBe(false);
    expect(asked.every((worksiteId) => worksiteId === 'ws-1')).toBe(true);
  });

  it('shows what is certified, retained, paid — and a payment ahead as such, never as a negative due', async () => {
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);
    const box = await card();
    expect(within(box).getByText('Payé d’avance')).toBeTruthy();
    expect(within(box).queryByText('Dû à ce jour')).toBeNull();
    expect(within(box).getByText('Payé au-delà du constaté')).toBeTruthy();
    expect(within(box).queryByText(/-\s?1/)).toBeNull();

    fireEvent.click(within(box).getByRole('button', { name: 'Voir le détail' }));
    expect(await screen.findByText('Plus-value bordures')).toBeTruthy();
  });

  it('says a gap of more than 20 points between what is stated and the planning — and none within', async () => {
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);
    expect(await screen.findByText('Écart : constaté 60 %, planning 30 %')).toBeTruthy();
    cleanup();
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={[task('t-1', 'Bordures', 45)]} />);
    await card();
    expect(screen.queryByText(/Écart/)).toBeNull();
  });

  it('creates a contract over the lowest lines only, in millimes and basis points', async () => {
    api.onPost('/worksites/ws-1/subcontracts').reply(201, { id: 'sc-2' });
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Nouveau contrat' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'Société Bordures du Sahel' });
    expect(screen.getAllByRole('option', { name: /Béton/ }).map((option) => option.textContent)).toEqual(['Béton Sud · 1234567A', 'Béton Sud · 74 000 000']);
    expect(within(dialog).queryByLabelText('Chaussée')).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le contrat' }));
    expect(await within(dialog).findByText('Cochez au moins une ligne du planning.')).toBeTruthy();
    await settle();
    expect(api.history.post).toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText(/Entreprise/), { target: { value: 's-1' } });
    fireEvent.change(within(dialog).getByLabelText(/Intitulé/), { target: { value: ' Bordures ' } });
    fireEvent.change(within(dialog).getByLabelText(/Montant du contrat/), { target: { value: '85000,5' } });
    fireEvent.change(within(dialog).getByLabelText(/Retenue de garantie/), { target: { value: '2,5' } });
    fireEvent.click(within(dialog).getByLabelText('Chaussée › Trottoirs'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le contrat' }));

    await waitFor(() => expect(api.history.post).toHaveLength(1));
    const body = JSON.parse(api.history.post[0]!.data as string) as Record<string, unknown>;
    expect(body).toMatchObject({ supplierId: 's-1', label: 'Bordures', amount: 85_000_500, retentionRateBp: 250, taskIds: ['t-2'] });
    expect(typeof body.requestId).toBe('string');
  });

  it('states on the newest statement read — lower without a reason, nothing is sent; the reason says to write no amount', async () => {
    api.onPost('/subcontracts/sc-1/statements').reply(201, {});
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);
    fireEvent.click(within(await card()).getByRole('button', { name: 'Constater' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/n’y écrivez aucun montant/)).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText(/Avancement/), { target: { value: '40' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le constat' }));
    expect(await within(dialog).findByText('L’avancement baisse depuis le dernier constat : dites pourquoi.')).toBeTruthy();
    await settle();
    expect(api.history.post).toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText('Motif'), { target: { value: 'Mesure reprise' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le constat' }));
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    expect(JSON.parse(api.history.post[0]!.data as string)).toMatchObject({ basedOn: 'st-2', percent: 40, reason: 'Mesure reprise' });
  });

  it('says another statement came in between, and reads the history again', async () => {
    api.onPost('/subcontracts/sc-1/statements').reply(409, {
      message: 'x',
      errors: [{ field: 'basedOn', code: SUBCONTRACT_ERRORS.statementChanged, message: 'x' }],
    });
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);
    fireEvent.click(within(await card()).getByRole('button', { name: 'Constater' }));
    const dialog = await screen.findByRole('dialog');
    const reads = () => api.history.get.filter((call) => call.url?.endsWith('/statements')).length;
    const before = reads();
    fireEvent.change(within(dialog).getByLabelText(/Avancement/), { target: { value: '70' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le constat' }));
    expect(await within(dialog).findByText('Un autre constat a été enregistré entre-temps. Relisez-le, puis recommencez.')).toBeTruthy();
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it('keeps a statement’s request id after a 5xx or a cut, even with the draft changed — and after a later refusal too: the first send may be saved', async () => {
    api
      .onPost('/subcontracts/sc-1/statements')
      .replyOnce(500)
      .onPost('/subcontracts/sc-1/statements')
      .networkErrorOnce()
      .onPost('/subcontracts/sc-1/statements')
      .replyOnce(400, { message: 'x', errors: [{ field: 'percent', code: SUBCONTRACT_ERRORS.percentRange, message: 'x' }] })
      .onPost('/subcontracts/sc-1/statements')
      .replyOnce(201, {});
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);
    fireEvent.click(within(await card()).getByRole('button', { name: 'Constater' }));
    const dialog = await screen.findByRole('dialog');
    const submit = () => fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le constat' }));
    const percent = (value: string) => fireEvent.change(within(dialog).getByLabelText(/Avancement/), { target: { value } });
    const ids = () => api.history.post.map((call) => (JSON.parse(call.data as string) as { requestId: string }).requestId);
    percent('70');
    submit();
    expect(await within(dialog).findByText('L’enregistrement n’a pas abouti. Réessayez.')).toBeTruthy();
    percent('75');
    submit();
    await waitFor(() => expect(ids()).toHaveLength(2));
    await settle();
    submit();
    await waitFor(() => expect(ids()).toHaveLength(3));
    await settle();
    percent('80');
    submit();
    await waitFor(() => expect(ids()).toHaveLength(4));
    const [first, second, third, fourth] = ids();
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(fourth).toBe(first);
  });

  it('keeps a contract’s request id through a 5xx, a 404 and the send that works: one contract, never two', async () => {
    api
      .onPost('/worksites/ws-1/subcontracts')
      .replyOnce(503)
      .onPost('/worksites/ws-1/subcontracts')
      .replyOnce(404, { message: 'x', errors: [{ field: 'supplierId', code: SUBCONTRACT_ERRORS.supplierUnknown, message: 'x' }] })
      .onPost('/worksites/ws-1/subcontracts')
      .replyOnce(201, { id: 'sc-2' });
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Nouveau contrat' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'Société Bordures du Sahel' });
    fireEvent.change(within(dialog).getByLabelText(/Entreprise/), { target: { value: 's-1' } });
    fireEvent.change(within(dialog).getByLabelText(/Intitulé/), { target: { value: 'Bordures' } });
    fireEvent.change(within(dialog).getByLabelText(/Montant du contrat/), { target: { value: '1000' } });
    fireEvent.click(within(dialog).getByLabelText('Chaussée › Bordures'));
    const submit = () => fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le contrat' }));
    const ids = () => api.history.post.map((call) => (JSON.parse(call.data as string) as { requestId: string }).requestId);
    submit();
    await waitFor(() => expect(ids()).toHaveLength(1));
    await settle();
    fireEvent.change(within(dialog).getByLabelText(/Intitulé/), { target: { value: 'Bordures PK 2' } });
    submit();
    await waitFor(() => expect(ids()).toHaveLength(2));
    await settle();
    submit();
    await waitFor(() => expect(ids()).toHaveLength(3));
    const [first, second, third] = ids();
    expect(second).toBe(first);
    expect(third).toBe(first);
  });

  it('puts the API refusal under its own field — `amendmentReason` under the reason', async () => {
    api.onPatch('/subcontracts/sc-1').reply(400, {
      message: 'x',
      errors: [{ field: 'amendmentReason', code: SUBCONTRACT_ERRORS.amendmentNeedsReason, message: 'x' }],
    });
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);
    fireEvent.click(within(await card()).getByRole('button', { name: 'Avenant' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Nouveau montant/), { target: { value: '90000' } });
    fireEvent.change(within(dialog).getByLabelText(/Motif de l’avenant/), { target: { value: 'Plus-value' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer l’avenant' }));
    await waitFor(() => expect(within(dialog).getByLabelText(/Motif de l’avenant/).getAttribute('aria-invalid')).toBe('true'));
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('puts a refused retention rate under its field — `retentionRateBp` is the retention field', async () => {
    api.onPost('/worksites/ws-1/subcontracts').reply(400, {
      message: 'x',
      errors: [{ field: 'retentionRateBp', code: SUBCONTRACT_ERRORS.invalid, message: 'x' }],
    });
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Nouveau contrat' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'Société Bordures du Sahel' });
    fireEvent.change(within(dialog).getByLabelText(/Entreprise/), { target: { value: 's-1' } });
    fireEvent.change(within(dialog).getByLabelText(/Intitulé/), { target: { value: 'Bordures' } });
    fireEvent.change(within(dialog).getByLabelText(/Montant du contrat/), { target: { value: '1000' } });
    fireEvent.click(within(dialog).getByLabelText('Chaussée › Bordures'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le contrat' }));
    await waitFor(() => expect(within(dialog).getByLabelText(/Retenue de garantie/).getAttribute('aria-invalid')).toBe('true'));
  });

  it('sends an amendment with its reason and the version read', async () => {
    api.onPatch('/subcontracts/sc-1').reply(204);
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);
    fireEvent.click(within(await card()).getByRole('button', { name: 'Avenant' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Nouveau montant/), { target: { value: '50000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer l’avenant' }));
    expect(await within(dialog).findByText('Le montant ne peut pas descendre sous le constaté.')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Nouveau montant/), { target: { value: '90000' } });
    fireEvent.change(within(dialog).getByLabelText(/Motif de l’avenant/), { target: { value: 'Plus-value' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer l’avenant' }));
    await waitFor(() => expect(api.history.patch).toHaveLength(1));
    expect(JSON.parse(api.history.patch[0]!.data as string)).toEqual({ version: 3, amount: 90_000_000, amendmentReason: 'Plus-value' });
  });
});
