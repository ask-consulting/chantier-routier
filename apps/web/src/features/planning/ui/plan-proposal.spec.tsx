import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLAN_PROPOSAL_ERRORS, Permission, type IPlanProposal, type IProposedTask } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';

/** The switch, flipped per test: the screen reads it through the module. */
const flags = vi.hoisted(() => ({ ready: true }));
vi.mock('../model/proposal', async (original) => ({
  ...(await original<typeof import('../model/proposal')>()),
  get PLAN_PROPOSAL_READY() {
    return flags.ready;
  },
}));
/** The rights held, per test: `worksite:manage` and `contract:manage` both open the proposal. */
const rights = vi.hoisted(() => ({ held: new Set<string>() }));
vi.mock('@/features/auth', () => ({ usePermission: (permission: string) => rights.held.has(permission) }));
import { WorksitePlanning } from './worksite-planning';

const PLAN_URL = '/worksites/ws-1/plan';
const PROPOSAL_URL = '/worksites/ws-1/plan/proposal';
const CREATE_URL = '/worksites/ws-1/plan/from-proposal';
const item = (key: string, label: string, number: string): IProposedTask => ({ key, contractItemId: key, label, number, unit: 'm²', quantity: 120 });
const PROPOSAL: IPlanProposal = {
  contractVersion: 'v1',
  phases: [
    { key: 'family:roadway', label: 'Chaussée', tasks: [item('i-1', 'Couche de base', '1.1'), item('i-2', 'Enrobé', '1.2')] },
    { key: 'family:other', label: 'Travaux', tasks: [item('i-3', 'Installation de chantier', '0.1')] },
  ],
  skipped: [{ contractItemId: 'i-4', number: '9.9', label: 'Option', reason: 'zeroQuantity' }],
};
const refusal = (status: number, code: string, params?: object) => [status, { message: 'x', errors: [{ field: 'phases', code, message: 'x', params }] }] as const;

let mock: MockAdapter;
beforeEach(() => {
  flags.ready = true;
  rights.held = new Set([Permission.WORKSITE_MANAGE, Permission.CONTRACT_MANAGE]);
  mock = new MockAdapter(apiClient);
  mock.onGet('/plan-templates').reply(200, []);
  mock.onGet('/organization-plans').reply(200, []);
  mock.onGet(PLAN_URL).reply(200, { tasks: [] });
});
afterEach(() => {
  mock.restore();
  cleanup();
});
const created = () => mock.history.post.filter((request) => request.url === CREATE_URL).map((request) => JSON.parse(request.data as string));
const open = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Proposer depuis le bordereau' }));
  return screen.findByRole('region', { name: 'Chaussée' });
};

describe('the planning proposed from the schedule', () => {
  it('is open in the code shipped: the switch as written, not as mocked here (#446)', async () => {
    const shipped = await vi.importActual<typeof import('../model/proposal')>('../model/proposal');
    expect(shipped.PLAN_PROPOSAL_READY).toBe(true);
  });

  it('is not offered while its switch is off', async () => {
    flags.ready = false;
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    // The start from a template is there; the proposal is not.
    expect(await screen.findByRole('button', { name: 'Partir de zéro' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Proposer depuis le bordereau' })).toBeNull();
  });

  it('is offered only with the contract’s right too: worksite:manage alone starts from a template, not from the schedule', async () => {
    rights.held = new Set([Permission.WORKSITE_MANAGE]);
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    expect(await screen.findByRole('button', { name: 'Partir de zéro' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Proposer depuis le bordereau' })).toBeNull();
    expect(mock.history.get.some((request) => request.url === PROPOSAL_URL)).toBe(false);
  });

  it('sends the proposal as left — renamed, moved, one taken out, an empty phase left out — and reads the planning again', async () => {
    mock.onGet(PROPOSAL_URL).reply(200, PROPOSAL);
    mock.onPost(CREATE_URL).reply(201, { tasks: [] });
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    const roadway = await open();
    // Said once for the whole proposal, not under each of its lines (docs/26 §1).
    expect(screen.getAllByText('Nommez le travail, jamais une personne : ce nom reste dans l’activité du chantier.')).toHaveLength(1);
    // Read only, with why.
    expect(screen.getByRole('region', { name: 'Articles sans tâche' }).textContent).toContain('quantité nulle');
    fireEvent.change(within(roadway).getByLabelText('Article 1.2'), { target: { value: '  Enrobé BB  ' } });
    fireEvent.click(within(roadway).getByRole('button', { name: 'Monter Enrobé BB' }));
    fireEvent.click(screen.getByRole('button', { name: 'Monter la phase Travaux' }));
    // Taken out, then its phase empty: shown, never sent.
    fireEvent.click(within(screen.getByRole('region', { name: 'Travaux' })).getByRole('button', { name: 'Retirer' }));
    expect(screen.getByRole('region', { name: 'Articles retirés' }).textContent).toContain('Installation de chantier');
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une phase' }));
    const reads = mock.history.get.filter((request) => request.url === PLAN_URL).length;
    fireEvent.click(screen.getByRole('button', { name: 'Créer le planning' }));
    await waitFor(() => expect(created()).toHaveLength(1));
    expect(created()[0]).toEqual({
      contractVersion: 'v1',
      phases: [
        {
          key: 'family:roadway',
          label: 'Chaussée',
          tasks: [
            { key: 'i-2', contractItemId: 'i-2', label: 'Enrobé BB' },
            { key: 'i-1', contractItemId: 'i-1', label: 'Couche de base' },
          ],
        },
      ],
    });
    await waitFor(() => expect(mock.history.get.filter((request) => request.url === PLAN_URL).length).toBeGreaterThan(reads));
    expect(await screen.findByRole('button', { name: 'Proposer depuis le bordereau' })).toBeTruthy();
  });

  it('holds the button on an empty name, and says which line the API refused', async () => {
    mock.onGet(PROPOSAL_URL).reply(200, PROPOSAL);
    mock.onPost(CREATE_URL).reply(...refusal(400, PLAN_PROPOSAL_ERRORS.unknownItem, { key: 'i-3' }));
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    const roadway = await open();
    const name = within(roadway).getByLabelText('Phase');
    fireEvent.change(name, { target: { value: '   ' } });
    expect(screen.getByText('Le nom est obligatoire.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Créer le planning' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(name, { target: { value: 'Chaussée' } });
    fireEvent.click(screen.getByRole('button', { name: 'Créer le planning' }));
    expect(await screen.findByText("Cet article n'est plus dans le bordereau.")).toBeTruthy();
    expect(screen.getByText('Une ligne a été refusée : corrigez-la puis réessayez.')).toBeTruthy();
  });

  it('says a refusal of the whole proposal (400 tooManyLines, no line named) in its own words', async () => {
    mock.onGet(PROPOSAL_URL).reply(200, PROPOSAL);
    mock.onPost(CREATE_URL).reply(...refusal(400, PLAN_PROPOSAL_ERRORS.tooManyLines));
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Créer le planning' }));
    expect(await screen.findByText('Trop de lignes : 100 phases et 2000 tâches au plus.')).toBeTruthy();
    expect(screen.queryByText('La création a échoué. Réessayez.')).toBeNull();
  });

  it('reads a new proposal when the schedule changed meanwhile (409), and says so', async () => {
    mock.onGet(PROPOSAL_URL).replyOnce(200, PROPOSAL).onGet(PROPOSAL_URL).reply(200, { ...PROPOSAL, contractVersion: 'v2' });
    mock.onPost(CREATE_URL).reply(...refusal(409, PLAN_PROPOSAL_ERRORS.contractChanged));
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    const roadway = await open();
    fireEvent.change(within(roadway).getByLabelText('Phase'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Créer le planning' }));
    expect(await screen.findByText('Le bordereau a changé pendant que vous travailliez : voici une nouvelle proposition.')).toBeTruthy();
    // A new draft: the name typed on the old one is not kept.
    expect(((await screen.findByRole('region', { name: 'Chaussée' })).querySelector('input') as HTMLInputElement).value).toBe('Chaussée');
    expect(mock.history.get.filter((request) => request.url === PROPOSAL_URL)).toHaveLength(2);
  });

  it('leaves for the planning someone else started meanwhile (409 planExists)', async () => {
    mock.onGet(PROPOSAL_URL).reply(200, PROPOSAL);
    mock.onPost(CREATE_URL).reply(...refusal(409, PLAN_PROPOSAL_ERRORS.planExists));
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Créer le planning' }));
    expect(await screen.findByRole('button', { name: 'Proposer depuis le bordereau' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Chaussée' })).toBeNull();
  });

  it('says there is nothing to propose from an empty schedule', async () => {
    mock.onGet(PROPOSAL_URL).reply(200, { contractVersion: 'v0', phases: [], skipped: [] });
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Proposer depuis le bordereau' }));
    expect(await screen.findByText('Rien à proposer')).toBeTruthy();
    expect(created()).toEqual([]);
  });
});
