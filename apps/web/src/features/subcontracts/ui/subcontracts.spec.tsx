import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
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
 *   6. **A send without an answer is held**: the same goes again, or is given up after a question.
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
    fireEvent.change(within(dialog).getByLabelText(/Montant du contrat/), { target: { value: '85.000' } });
    expect(within(dialog).queryByText(/Compris :/)).toBeNull();
    expect(within(dialog).getByText('Quel montant voulez-vous dire ?')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Montant du contrat/), { target: { value: '85 000,5' } });
    expect(within(dialog).getByText(/Compris : \W*85\s000\sdinars 500\smillimes/)).toBeTruthy();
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

  const SILENT = 'Pas de réponse : c’est peut-être enregistré. Renvoyez tel quel, rien ne sera enregistré deux fois.';
  const REFUSED = /Ce renvoi est refusé, et l’envoi d’avant est resté sans réponse/;
  const press = (dialog: HTMLElement, name: string) => fireEvent.click(within(dialog).getByRole('button', { name }));
  const sent = (method: 'post' | 'patch' = 'post') => api.history[method].map((call) => JSON.parse(call.data as string) as Record<string, unknown>);
  const openStatement = async (percent: string) => {
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);
    press(await card(), 'Constater');
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Avancement/), { target: { value: percent } });
    return dialog;
  };
  const openContract = async () => {
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Nouveau contrat' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'Société Bordures du Sahel' });
    fireEvent.change(within(dialog).getByLabelText(/Entreprise/), { target: { value: 's-1' } });
    fireEvent.change(within(dialog).getByLabelText(/Intitulé/), { target: { value: 'Bordures' } });
    fireEvent.change(within(dialog).getByLabelText(/Montant du contrat/), { target: { value: '1000' } });
    fireEvent.click(within(dialog).getByLabelText('Chaussée › Bordures'));
    return dialog;
  };

  it('holds a statement sent without an answer: the very same goes again, on the statement it was based on, whatever was read since', async () => {
    api.onPost('/subcontracts/sc-1/statements').replyOnce(500);
    api.onPost('/subcontracts/sc-1/statements').networkErrorOnce();
    api.onPost('/subcontracts/sc-1/statements').replyOnce(400, { message: 'x', errors: [{ field: 'percent', code: SUBCONTRACT_ERRORS.percentRange, message: 'x' }] });
    api.onPost('/subcontracts/sc-1/statements').replyOnce(200, { id: 'st-3', replayed: true });
    const dialog = await openStatement('70');
    // The first send was saved: the list read after it shows 70 %, on a newer statement.
    api.onGet('/worksites/ws-1/subcontracts').reply(200, [{ ...withMoney, lastStatement: { percent: 90, on: '2026-12-11', byLabel: 'Sami Trabelsi' } }]);
    api.onGet('/subcontracts/sc-1/statements').reply(200, [{ ...STATEMENTS[0], id: 'st-3', percent: 90 }, ...STATEMENTS]);
    press(dialog, 'Enregistrer le constat');

    expect(await within(dialog).findByText(SILENT)).toBeTruthy();
    expect(await within(dialog).findByText('Dernier constat : 90 %')).toBeTruthy();
    // 70 % is now a step down: nothing to say of it, what was sent was right when it left.
    expect(within(dialog).queryByText(/L’avancement baisse/)).toBeNull();
    expect(within(dialog).getByLabelText(/Avancement/).matches(':disabled')).toBe(true);
    expect(within(dialog).getByLabelText('Motif').matches(':disabled')).toBe(true);
    press(dialog, 'Renvoyer');
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(await within(dialog).findByText(SILENT)).toBeTruthy();
    press(dialog, 'Renvoyer');
    // Refused, it says nothing of the first one: no field to correct, and still the same content.
    expect(await within(dialog).findByText(REFUSED)).toBeTruthy();
    expect(within(dialog).queryByText(SILENT)).toBeNull();
    expect(within(dialog).getByLabelText(/Avancement/).getAttribute('aria-invalid')).not.toBe('true');
    press(dialog, 'Renvoyer');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(sent()).toHaveLength(4);
    expect(sent()[0]).toMatchObject({ basedOn: 'st-2', percent: 70 });
    expect(typeof sent()[0]!.requestId).toBe('string');
    sent().forEach((body) => expect(body).toEqual(sent()[0]));
  });

  it('holds a contract sent without an answer, and gives it up only after a question — the list is read again', async () => {
    api.onPost('/worksites/ws-1/subcontracts').reply(503);
    const dialog = await openContract();
    press(dialog, 'Enregistrer le contrat');
    expect(await within(dialog).findByText(SILENT)).toBeTruthy();
    expect(within(dialog).getByLabelText(/Intitulé/).matches(':disabled')).toBe(true);
    expect(within(dialog).getByLabelText('Chaussée › Bordures').matches(':disabled')).toBe(true);

    press(dialog, 'Abandonner');
    const question = (await screen.findByText('Abandonner cet envoi ?')).closest('dialog')!;
    fireEvent.click(within(question).getByText('Revenir'));
    expect(within(dialog).getByText(SILENT)).toBeTruthy();
    press(dialog, 'Renvoyer');
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]).toEqual(sent()[0]);
    await within(dialog).findByText(SILENT);
    await settle();

    const reads = () => api.history.get.filter((call) => call.url?.endsWith('/worksites/ws-1/subcontracts')).length;
    press(dialog, 'Abandonner');
    const before = reads();
    press((await screen.findByText('Abandonner cet envoi ?')).closest('dialog')!, 'Abandonner');
    await waitFor(() => expect(screen.queryByLabelText(/Intitulé/)).toBeNull());
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it('leaves the form open to a correction after a plain refusal, under another key', async () => {
    api.onPost('/worksites/ws-1/subcontracts').replyOnce(409, { message: 'x', errors: [{ field: 'requestId', code: SUBCONTRACT_ERRORS.requestIdTaken, message: 'x' }] });
    api.onPost('/worksites/ws-1/subcontracts').replyOnce(201, { id: 'sc-2', replayed: false });
    const dialog = await openContract();
    press(dialog, 'Enregistrer le contrat');
    expect(await within(dialog).findByText(/Ce formulaire a déjà été envoyé avec un autre contenu/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Intitulé/), { target: { value: 'Trottoirs' } });
    press(dialog, 'Enregistrer le contrat');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent()[1]).toMatchObject({ label: 'Trottoirs' });
    expect(sent()[1]!.requestId).not.toBe(sent()[0]!.requestId);
  });

  it('takes back a send still waiting for the network: closed, nothing leaves when it is back', async () => {
    const dialog = await openStatement('70');
    onlineManager.setOnline(false);
    try {
      press(dialog, 'Enregistrer le constat');
      await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Annuler' }).matches(':disabled')).toBe(false));
      expect(within(dialog).getByLabelText(/Avancement/).matches(':disabled')).toBe(true);
      press(dialog, 'Annuler');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    } finally {
      onlineManager.setOnline(true);
    }
    await settle();
    expect(sent()).toHaveLength(0);
  });

  it('sends an amendment again on the version it was made on: refused as changed, it may be its own doing', async () => {
    api.onPatch('/subcontracts/sc-1').replyOnce(504);
    api.onPatch('/subcontracts/sc-1').replyOnce(409, { message: 'x', errors: [{ field: 'version', code: 'form.errors.stale', message: 'x' }] });
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);
    press(await card(), 'Avenant');
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Nouveau montant/), { target: { value: '90000' } });
    fireEvent.change(within(dialog).getByLabelText(/Motif de l’avenant/), { target: { value: 'Plus-value' } });
    api.onGet('/worksites/ws-1/subcontracts').reply(200, [{ ...withMoney, version: 4, amount: 90_000_000 }]);
    press(dialog, 'Enregistrer l’avenant');
    expect(await within(dialog).findByText(SILENT)).toBeTruthy();
    expect(await within(dialog).findByText(/Montant actuel : \W*90/)).toBeTruthy();
    press(dialog, 'Renvoyer');
    expect(await within(dialog).findByText(REFUSED)).toBeTruthy();
    expect(within(dialog).queryByText(/Le contrat a changé entre-temps/)).toBeNull();
    expect(sent('patch').map((body) => body.version)).toEqual([3, 3]);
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
    fireEvent.change(within(dialog).getByLabelText(/Nouveau montant/), { target: { value: '90 000' } });
    expect(within(dialog).getByText(/Compris : \W*90\s000\sdinars/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Motif de l’avenant/), { target: { value: 'Plus-value' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer l’avenant' }));
    await waitFor(() => expect(api.history.patch).toHaveLength(1));
    expect(JSON.parse(api.history.patch[0]!.data as string)).toEqual({ version: 3, amount: 90_000_000, amendmentReason: 'Plus-value' });
  });
});

describe('deleting a contract with nothing on it', () => {
  const empty: ISubcontract = { ...withMoney, lastStatement: null, certified: 0, retention: 0, paid: 0, due: 0 };
  const ask = async () => {
    api.onGet('/worksites/ws-1/subcontracts').reply(200, [empty]);
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);
    fireEvent.click(within(await card()).getByRole('button', { name: 'Supprimer' }));
    return screen.findByRole('dialog');
  };
  const confirm = (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole('button', { name: 'Supprimer' }));

  it.each([
    ['stated', { ...empty, lastStatement: withMoney.lastStatement }, true],
    ['paid', { ...empty, paid: 1 }, true],
    ['empty, without the right to order', empty, false],
  ])('not offered: %s', async (_case, contract, orders) => {
    if (!orders) {
      granted.delete(Permission.PURCHASE_ORDER);
    }
    api.onGet('/worksites/ws-1/subcontracts').reply(200, [contract]);
    renderWithProviders(<Subcontracts worksiteId="ws-1" tasks={PLAN} />);
    expect(within(await card()).queryByRole('button', { name: 'Supprimer' })).toBeNull();
  });

  const MISSING = /n’est plus dans la liste/;

  it.each([204, 404])('asked first, then gone from the list (%i) — a 404 is not said to be a deletion', async (status) => {
    const dialog = await ask();
    expect(within(dialog).getByText(/ne revient pas/)).toBeTruthy();
    expect(api.history.delete).toHaveLength(0);
    api.onDelete('/subcontracts/sc-1').reply(status);
    api.onGet('/worksites/ws-1/subcontracts').reply(200, []);
    confirm(dialog);
    await waitFor(() => expect(screen.queryByRole('heading', { name: withMoney.label })).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.history.delete).toHaveLength(1);
    if (status === 404) {
      expect((await screen.findByText(MISSING)).textContent).toContain(withMoney.label);
    } else {
      expect(screen.queryByText(MISSING)).toBeNull();
    }
  });

  it.each([204, 404])('gone (%i), the list not read again: the question closes all the same', async (status) => {
    const dialog = await ask();
    api.onDelete('/subcontracts/sc-1').reply(status);
    api.onGet('/worksites/ws-1/subcontracts').reply(500);
    confirm(dialog);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 4000 });
    // Not read again: nothing says it left the list.
    expect(screen.queryByText(MISSING)).toBeNull();
    expect(screen.queryAllByText(/la liste n’a pas pu être relue/)).toHaveLength(status === 404 ? 1 : 0);
  });

  it.each([
    [409, SUBCONTRACT_ERRORS.subcontractInUse, /même annulé : il ne peut plus être supprimé/],
    [409, SUBCONTRACT_ERRORS.worksiteCompleted, /Le chantier est terminé/],
    [403, 'x', /n’a pas été supprimé/],
    [503, 'x', /^Pas de réponse : le contrat est peut-être déjà supprimé/],
  ])('kept (%i %s): said in the question, which stays open', async (status, code, said) => {
    api.onDelete('/subcontracts/sc-1').reply(status, { message: 'x', errors: [{ field: 'id', code, message: 'x' }] });
    const dialog = await ask();
    confirm(dialog);
    expect(await within(dialog).findByText(said)).toBeTruthy();
    // Asked again: the earlier refusal is not this one's.
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Annuler' }).at(-1)!);
    fireEvent.click(within(await card()).getByRole('button', { name: 'Supprimer' }));
    expect(within(await screen.findByRole('dialog')).queryByText(said)).toBeNull();
  });
});
