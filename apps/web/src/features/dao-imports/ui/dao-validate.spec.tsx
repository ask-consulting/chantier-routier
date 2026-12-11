import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, type IDaoImport, type IDaoProposal } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { StubClientPicker } from './client-picker.stub';
import { useDaoImport } from '../api/dao-imports.queries';
import { DaoProposalReview } from './dao-proposal';
import { DaoValidate } from './dao-validate';

const state = vi.hoisted(() => ({ held: new Set<string>() }));
vi.mock('@/features/auth', () => ({
  usePermissionEverywhere: (permission: string) => state.held.has(permission),
}));
vi.mock('../model/ready', () => ({ DAO_IMPORTS_READY: true, DAO_PROPOSAL_EDIT_READY: true }));

const ID = '0b9a3c1e-5d2f-4a8b-9c7d-1e2f3a4b5c6d';
const URL = `/dao-imports/${ID}/validate`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const proposal: IDaoProposal = {
  lots: [],
  facts: {
    label: { value: '  Réhabilitation de la RN7  ', source: null },
    tenderNumber: { value: 'AO-2026-12', source: null },
  },
  sections: [],
  items: [],
};
const draft: IDaoImport = {
  id: ID,
  status: 'ready',
  failure: null,
  files: [],
  createdAt: '2026-12-08T09:00:00.000Z',
  createdBy: { id: 'u-1', name: 'Amel K.' },
  lot: null,
  proposal,
  version: 4,
  worksiteId: null,
  validatedAt: null,
};

let api: MockAdapter;
beforeEach(() => {
  state.held = new Set([Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE, Permission.BUDGET_READ]);
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  cleanup();
});

const create = () => screen.getByRole('button', { name: 'Créer le chantier' }) as HTMLButtonElement;
const posted = () => api.history.post.filter((request) => request.url === URL).map((request) => JSON.parse(request.data as string) as Record<string, unknown>);
const refusal = (status: number, field: string, code: string) => [status, { message: 'x', errors: [{ field, code, message: 'x' }] }] as const;

describe('« Créer le chantier » from a read draft (docs/29)', () => {
  it('proposes the market’s label and its tender number, and makes the worksite from the proposal kept', async () => {
    api.onPost(URL).reply(200, { worksiteId: 'w-9' });
    renderWithProviders(<DaoValidate draft={draft} version={4} proposal={proposal} unsaved={false} ClientPicker={StubClientPicker} />);
    expect((screen.getByLabelText('Nom du chantier') as HTMLInputElement).value).toBe('Réhabilitation de la RN7');
    expect((screen.getByLabelText('Code du chantier') as HTMLInputElement).value).toBe('AO-2026-12');
    fireEvent.change(screen.getByLabelText('Code du chantier'), { target: { value: '  RN7-26  ' } });
    fireEvent.click(create());
    expect(await screen.findByText('Le chantier de ce DAO est créé.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ouvrir le chantier' }).getAttribute('href')).toBe('/worksites/w-9');
    const [body] = posted();
    expect(body).toEqual({ requestId: expect.stringMatching(UUID), version: 4, worksiteName: 'Réhabilitation de la RN7', worksiteCode: 'RN7-26', clientId: null });
  });

  it('proposes a title read over two lines as one — the API takes no line break in a name', async () => {
    api.onPost(URL).reply(200, { worksiteId: 'w-9' });
    const twoLines: IDaoProposal = { ...proposal, facts: { ...proposal.facts, label: { value: 'Réhabilitation de la RN7\r\n\tentre   Béja et Jendouba\u200F', source: null } } };
    renderWithProviders(<DaoValidate draft={draft} version={4} proposal={twoLines} unsaved={false} ClientPicker={StubClientPicker} />);
    expect((screen.getByLabelText('Nom du chantier') as HTMLInputElement).value).toBe('Réhabilitation de la RN7 entre Béja et Jendouba');
    fireEvent.click(create());
    await screen.findByText('Le chantier de ce DAO est créé.');
    expect(posted()[0]).toMatchObject({ worksiteName: 'Réhabilitation de la RN7 entre Béja et Jendouba' });
  });

  it('sends the client picked', async () => {
    api.onPost(URL).reply(200, { worksiteId: 'w-9' });
    renderWithProviders(<DaoValidate draft={draft} version={4} proposal={proposal} unsaved={false} ClientPicker={StubClientPicker} />);
    await screen.findByRole('option', { name: 'Ministère de l’Équipement' });
    fireEvent.change(screen.getByLabelText('Client'), { target: { value: 'c-1' } });
    fireEvent.click(create());
    await screen.findByText('Le chantier de ce DAO est créé.');
    expect(posted()[0]).toMatchObject({ clientId: 'c-1' });
  });

  it('waits for the corrections not saved: the worksite is made from the proposal kept', () => {
    renderWithProviders(<DaoValidate draft={draft} version={4} proposal={proposal} unsaved ClientPicker={StubClientPicker} />);
    expect(screen.getByText('Enregistrez d’abord vos corrections : le chantier se crée à partir de la proposition enregistrée.')).toBeTruthy();
    expect(create().disabled).toBe(true);
  });

  it('sends no name or code empty, or past its bound as shared counts it', () => {
    renderWithProviders(<DaoValidate draft={draft} version={4} proposal={proposal} unsaved={false} ClientPicker={StubClientPicker} />);
    fireEvent.change(screen.getByLabelText('Code du chantier'), { target: { value: '   ' } });
    expect(create().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Code du chantier'), { target: { value: 'x'.repeat(51) } });
    expect(create().disabled).toBe(true);
    expect(screen.getByText('50 caractères au plus.')).toBeTruthy();
    // 50 characters of two UTF-16 units each: 50 as the API counts.
    fireEvent.change(screen.getByLabelText('Code du chantier'), { target: { value: '\u{1D411}'.repeat(50) } });
    expect(create().disabled).toBe(false);
  });

  it('keeps its key when sent again unchanged after a cut — the same worksite — and draws a new one once the body changed', async () => {
    api.onPost(URL).networkErrorOnce();
    api.onPost(URL).reply(...refusal(409, 'worksiteCode', 'form.errors.worksiteCodeTaken'));
    renderWithProviders(<DaoValidate draft={draft} version={4} proposal={proposal} unsaved={false} ClientPicker={StubClientPicker} />);
    fireEvent.click(create());
    expect(await screen.findByText('Le chantier n’a pas pu être créé. Réessayez.')).toBeTruthy();
    fireEvent.click(create());
    // The code taken is said under its box.
    expect(await screen.findByText('Ce code est déjà celui d’un autre chantier : choisissez-en un autre.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Code du chantier'), { target: { value: 'AO-2026-12-B' } });
    fireEvent.click(create());
    await waitFor(() => expect(posted()).toHaveLength(3));
    const [first, again, changed] = posted();
    expect(again!.requestId).toBe(first!.requestId);
    expect(changed!.requestId).not.toBe(first!.requestId);
  });

  it('after a cut where the worksite was made all the same, reads the draft again and offers it — never « Réessayez »', async () => {
    api.onGet(`/dao-imports/${ID}`).replyOnce(200, draft);
    api.onGet(`/dao-imports/${ID}`).reply(200, { ...draft, worksiteId: 'w-9', validatedAt: '2026-12-11T10:00:00.000Z' });
    api.onPost(URL).networkError();
    function Live() {
      const { data } = useDaoImport(ID);
      return data?.proposal ? <DaoProposalReview draft={data} proposal={data.proposal} ClientPicker={StubClientPicker} /> : null;
    }
    renderWithProviders(<Live />);
    fireEvent.click(await screen.findByRole('button', { name: 'Créer le chantier' }));
    expect((await screen.findByRole('link', { name: 'Ouvrir le chantier' })).getAttribute('href')).toBe('/worksites/w-9');
    expect(screen.queryByText('Le chantier n’a pas pu être créé. Réessayez.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Créer le chantier' })).toBeNull();
  });

  it('draws a new key after the API said the key was taken', async () => {
    api.onPost(URL).replyOnce(...refusal(409, 'requestId', 'daoImport.errors.requestIdTaken'));
    api.onPost(URL).reply(200, { worksiteId: 'w-9' });
    renderWithProviders(<DaoValidate draft={draft} version={4} proposal={proposal} unsaved={false} ClientPicker={StubClientPicker} />);
    fireEvent.click(create());
    expect(await screen.findByText('La demande n’a pas abouti : recommencez.')).toBeTruthy();
    fireEvent.click(create());
    await screen.findByText('Le chantier de ce DAO est créé.');
    const [first, second] = posted();
    expect(second!.requestId).not.toBe(first!.requestId);
  });

  it.each([
    [refusal(403, 'proposal', 'daoImport.errors.pricesNeedBudget'), 'La proposition contient des prix : seule une personne qui lit le budget de tous les chantiers peut créer ce chantier.'],
    [refusal(409, 'items', 'daoImport.errors.duplicateNumber'), 'Deux lignes du bordereau ont le même numéro : corrigez-les et enregistrez avant de créer le chantier.'],
    [refusal(409, 'version', 'form.errors.stale'), 'Le brouillon a changé entre-temps : il vient d’être relu. Vérifiez-le, puis créez le chantier.'],
    [refusal(409, 'status', 'daoImport.errors.alreadyValidated'), 'Le chantier de ce DAO a déjà été créé : la page a été relue.'],
  ])('says a refusal by its code (%#), and reads the draft again on a 409', async (answer, said) => {
    api.onPost(URL).reply(answer[0], answer[1]);
    api.onGet(`/dao-imports/${ID}`).reply(200, draft);
    renderWithProviders(<DaoValidate draft={draft} version={4} proposal={proposal} unsaved={false} ClientPicker={StubClientPicker} />);
    fireEvent.click(create());
    expect(await screen.findByText(said)).toBeTruthy();
  });
});

describe('the worksite on screen 2', () => {
  it('offers to make it to whoever manages contracts and worksites everywhere — nobody else', () => {
    state.held = new Set([Permission.CONTRACT_MANAGE]);
    renderWithProviders(<DaoProposalReview draft={draft} proposal={proposal} ClientPicker={StubClientPicker} />);
    expect(screen.queryByRole('button', { name: 'Créer le chantier' })).toBeNull();
    cleanup();
    state.held = new Set([Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE]);
    renderWithProviders(<DaoProposalReview draft={draft} proposal={proposal} ClientPicker={StubClientPicker} />);
    expect(screen.getByRole('button', { name: 'Créer le chantier' })).toBeTruthy();
  });

  it('keeps « Créer » closed while a line is still being typed — a value not applied is never lost in silence', () => {
    state.held = new Set([Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE, Permission.BUDGET_READ]);
    const withLine: IDaoProposal = {
      ...proposal,
      items: [{ section: null, number: 'A.1', label: 'Décapage', unit: 'm²', contractQuantity: 100, unitPrice: 1_250_000, source: null }],
    };
    renderWithProviders(<DaoProposalReview draft={{ ...draft, proposal: withLine }} proposal={withLine} ClientPicker={StubClientPicker} />);
    expect(create().disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Corriger l’article A.1' }));
    expect(create().disabled).toBe(true);
    expect(screen.getByText('Enregistrez d’abord vos corrections : le chantier se crée à partir de la proposition enregistrée.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(create().disabled).toBe(false);
  });

  it('offers no card for a draft without the version read: the API takes 1 at least, never 0', () => {
    state.held = new Set([Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE]);
    for (const version of [undefined, 0]) {
      renderWithProviders(<DaoProposalReview draft={{ ...draft, version }} proposal={proposal} ClientPicker={StubClientPicker} />);
      expect(screen.queryByRole('button', { name: 'Créer le chantier' })).toBeNull();
      cleanup();
    }
  });

  it('shows the worksite a draft made, with the way to it, to any reader — and never a second « Créer », even to whoever could make one', () => {
    state.held = new Set();
    renderWithProviders(<DaoProposalReview draft={{ ...draft, worksiteId: 'w-9', validatedAt: '2026-12-10T10:00:00.000Z' }} proposal={proposal} ClientPicker={StubClientPicker} />);
    expect(screen.getByRole('link', { name: 'Ouvrir le chantier' })).toBeTruthy();
    cleanup();
    state.held = new Set([Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE]);
    renderWithProviders(<DaoProposalReview draft={{ ...draft, worksiteId: 'w-9', validatedAt: '2026-12-10T10:00:00.000Z' }} proposal={proposal} ClientPicker={StubClientPicker} />);
    expect(screen.getByRole('link', { name: 'Ouvrir le chantier' }).getAttribute('href')).toBe('/worksites/w-9');
    expect(screen.queryByRole('button', { name: 'Créer le chantier' })).toBeNull();
  });
});
