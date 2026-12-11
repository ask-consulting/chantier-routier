import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contractTotals, Permission, type IDaoImport, type IDaoProposal, type IDaoProposedItem } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { useDaoImport } from '../api/dao-imports.queries';
import { StubClientPicker } from './client-picker.stub';
import { DaoProposalReview } from './dao-proposal';

const state = vi.hoisted(() => ({ held: new Set<string>() }));
vi.mock('@/features/auth', () => ({
  usePermissionEverywhere: (permission: string) => state.held.has(permission),
}));
// The route is the back's 6a (#550): open here, as it will be once it is on develop.
vi.mock('../model/ready', () => ({ DAO_IMPORTS_READY: true, DAO_PROPOSAL_EDIT_READY: true }));
let api: MockAdapter;
beforeEach(() => {
  state.held = new Set([Permission.BUDGET_READ]);
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  cleanup();
});

const HOSTILE = '<img src=x onerror=alert(1)>';
const draft: IDaoImport = {
  id: '0b9a3c1e-5d2f-4a8b-9c7d-1e2f3a4b5c6d',
  status: 'ready',
  failure: null,
  files: [
    { id: 'f-1', kind: 'pdf', originalName: 'CPS RN7.pdf', size: 1_000, pages: 40, truncated: false },
    { id: 'f-2', kind: 'xlsx', originalName: 'BPU.xlsx', size: 1_000, pages: null, truncated: false },
    { id: 'f-3', kind: 'docx', originalName: 'RC.docx', size: 1_000, pages: 12, truncated: false },
  ],
  createdAt: '2026-12-08T09:00:00.000Z',
  createdBy: { id: 'u-1', name: 'Amel K.' },
  lot: null,
  proposal: null,
  worksiteId: null,
  validatedAt: null,
};
const item = (over: Partial<IDaoProposedItem>): IDaoProposedItem => ({ section: '1', number: '1.1', label: 'Décapage', unit: 'm²', contractQuantity: 100, unitPrice: 2_000, source: { fileId: 'f-2', page: null }, ...over });
const items = [
  item({}),
  item({ number: '1.2', label: HOSTILE, contractQuantity: 0, unitPrice: 1_000 }),
  item({ section: '2', number: '2.1', label: 'Enrobé', unit: 't', contractQuantity: 50, unitPrice: 100_000 }),
  item({ section: '2', number: '2.1', label: 'Bordure', unit: 'ml', contractQuantity: 10, unitPrice: 30_000, source: null }),
  item({ section: null, number: '9.1', label: 'Signalisation', unit: 'u', contractQuantity: 1, unitPrice: 5_000 }),
];
const computed = contractTotals(items, 190);
const priced: IDaoProposal = {
  lots: [],
  facts: {
    label: { value: 'Réhabilitation de la RN7', source: { fileId: 'f-1', page: 3 } },
    durationDays: { value: 120, source: { fileId: 'f-1', page: 7 } },
    vatPermille: { value: 190, source: null },
  },
  amountExclTax: { value: computed.exclTax!, source: { fileId: 'f-1', page: 2 } },
  sections: [
    { number: '1', label: 'Terrassements', source: { fileId: 'f-2', page: null } },
    { number: '2', label: 'Chaussée', source: null },
  ],
  items,
  printedTotals: { exclTax: { value: computed.exclTax!, source: null }, vat: { value: computed.vat! + 1, source: null }, inclTax: null },
};
/** As the API sends it without `budget:read`: no amount at all. */
const unpriced: IDaoProposal = {
  lots: [],
  facts: priced.facts,
  sections: priced.sections,
  items: items.map(({ unitPrice: _price, ...rest }) => rest),
};

const view = (proposal: IDaoProposal) => renderWithProviders(<DaoProposalReview draft={{ ...draft, proposal }} proposal={proposal} ClientPicker={StubClientPicker} />);
const row = (text: string) => screen.getAllByText(text).map((cell) => cell.closest('tr')).find(Boolean) as HTMLElement;
const bare = (text: string | null | undefined) => (text ?? '').replace(/[\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();

describe('screen 2 — a ready draft, read only', () => {
  it('shows each fact with where it was read, and a fact not read as one to fill in', () => {
    view(priced);
    const label = screen.getByText('Réhabilitation de la RN7').closest('div')!.parentElement as HTMLElement;
    expect(bare(label.textContent)).toContain('CPS RN7.pdf, p. 3');
    expect(bare(screen.getByText('120 jours').closest('div')!.parentElement!.textContent)).toContain('CPS RN7.pdf, p. 7');
    // Read, but the reading did not say where.
    expect(bare(screen.getByText('19 %').closest('div')!.parentElement!.textContent)).toContain('page non indiquée');
    expect(screen.getAllByText('Non lu : à saisir').length).toBeGreaterThan(0);
  });

  it('lists the lines by chapter — those outside last — names as text only, a number twice marked on both lines', () => {
    view(priced);
    const rows = screen.getAllByRole('row').map((tr) => bare(tr.textContent));
    const at = (text: string) => rows.findIndex((line) => line.includes(text));
    expect(at('1 — Terrassements')).toBeLessThan(at('Décapage'));
    expect(at('Décapage')).toBeLessThan(at('2 — Chaussée'));
    expect(at('2 — Chaussée')).toBeLessThan(at('Enrobé'));
    expect(at('Hors chapitre')).toBeLessThan(at('Signalisation'));
    expect(at('Bordure')).toBeLessThan(at('Hors chapitre'));
    expect(screen.getByText(HOSTILE)).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
    expect(within(row('Enrobé')).getByText(/numéro en double/)).toBeTruthy();
    expect(within(row('Bordure')).getByText(/numéro en double/)).toBeTruthy();
    expect(within(row('Décapage')).queryByText(/numéro en double/)).toBeNull();
    expect(within(row('Décapage')).getByText(/BPU\.xlsx/)).toBeTruthy();
  });

  it('says what to check — the number twice as blocking, the totals that differ, nil quantity, no price', () => {
    view(priced);
    const alert = screen.getByRole('alert');
    expect(bare(alert.textContent)).toContain('Un numéro d’article est en double : 2.1. La validation le refusera : corrigez-le.');
    expect(alert.textContent).toContain('Les totaux recalculés diffèrent des totaux imprimés');
    expect(alert.textContent).toContain('1 article a une quantité nulle.');
    // The HT worked out is the market's amount read: no alert for it.
    expect(alert.textContent).not.toContain('montant du marché');
    // The VAT row differs, said in words and not only in colour; the HT agrees.
    expect(bare(row('TVA').textContent)).toContain('différent');
    expect(bare(row('Total HT').textContent)).toContain('concorde');
  });

  it('says a line without a price — and works out no total then, rather than one short', () => {
    view({ ...priced, items: [...items.slice(0, 2), item({ number: '3.1', label: 'Sans prix', unitPrice: null })] });
    expect(screen.getByRole('alert').textContent).toContain('1 article n’a pas de prix unitaire.');
    expect(bare(row('Total HT').textContent)).not.toContain('concorde');
    expect(bare(row('Total HT').textContent)).not.toContain('différent');
  });

  it('shows no price, no amount and no total without budget:read — as the API sends it', () => {
    state.held = new Set();
    view(unpriced);
    expect(screen.queryByText('Prix unitaire')).toBeNull();
    expect(screen.queryByText('Montant du marché HT')).toBeNull();
    expect(screen.queryByText('Totaux')).toBeNull();
    expect(screen.queryByText(/prix unitaire\./)).toBeNull();
    expect(screen.queryByText(/totaux/i)).toBeNull();
    // The number twice is still said: it is not an amount.
    expect(bare(screen.getByRole('alert').textContent)).toContain('2.1');
  });

  it('says where in each kind of file: a PDF’s page, a Word document’s part, a workbook by its name alone', () => {
    view({ ...priced, facts: { ...priced.facts, lot: { value: 'Lot 2', source: { fileId: 'f-3', page: 4 } } } });
    expect(bare(screen.getByText('Lot 2').closest('div')!.parentElement!.textContent)).toContain('RC.docx, partie 4');
    expect(bare(row('Décapage').textContent)).toContain('BPU.xlsx');
    expect(bare(row('Décapage').textContent)).not.toMatch(/p\. |partie/);
    // A workbook's source names no page: never « p. null ».
    cleanup();
    view({ ...priced, items: [item({ source: { fileId: 'f-2', page: null } })] });
    expect(document.body.textContent).not.toContain('null');
  });

  it('puts no source on « Hors chapitre »: a heading of its own, not one read', () => {
    view(priced);
    expect(bare(row('Hors chapitre').textContent)).toBe('Hors chapitre');
  });

  it('says how many values were read without saying where', () => {
    view(priced);
    expect(screen.getByRole('alert').textContent).toContain('2 valeurs ont été lues sans dire où');
  });

  it('says nothing is flagged when nothing is — and to check each value still', () => {
    state.held = new Set();
    const clean: IDaoProposal = { ...unpriced, facts: { label: priced.facts.label! }, items: [unpriced.items[0]!] };
    view(clean);
    expect(screen.getByText('Rien à signaler dans la lecture : vérifiez tout de même chaque valeur avec sa source.')).toBeTruthy();
  });
});

describe('screen 2 — corrections, saved as one proposal (docs/29, #550)', () => {
  const MAKES = [Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE];
  const PUT = `/dao-imports/${draft.id}/proposal`;
  const versioned = (proposal: IDaoProposal) => renderWithProviders(<DaoProposalReview draft={{ ...draft, proposal, version: 3 }} proposal={proposal} ClientPicker={StubClientPicker} />);
  const correct = (number: string) => fireEvent.click(screen.getAllByRole('button', { name: `Corriger l’article ${number}` })[0]!);
  const box = (name: string) => screen.getByRole('textbox', { name });
  const type = (name: string, value: string) => fireEvent.change(box(name), { target: { value } });
  const sent = () => JSON.parse(api.history.put[0]!.data as string) as { version: number; items: IDaoProposedItem[]; sections: { label: string }[]; amountExclTax?: unknown };

  it('corrects a line where it stands — marked « modifiée », the totals with it — and saves the whole proposal at the version read', async () => {
    state.held = new Set([Permission.BUDGET_READ, ...MAKES]);
    api.onPut(PUT).reply(200, { ...draft, proposal: priced, version: 4 });
    versioned(priced);
    correct('1.1');
    type('Désignation', 'Décapage de la terre végétale');
    type('Qté au marché', '80,5');
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));

    const line = row('Décapage de la terre végétale');
    expect(within(line).getByText('modifiée')).toBeTruthy();
    expect(within(line).getByText('80,5')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les corrections' }));

    await waitFor(() => expect(api.history.put).toHaveLength(1));
    const body = sent();
    expect(body.version).toBe(3);
    expect(body.items[0]).toEqual({ ...items[0], label: 'Décapage de la terre végétale', contractQuantity: 80.5 });
    expect(body.items.slice(1)).toEqual(items.slice(1));
    expect(body.amountExclTax).toEqual(priced.amountExclTax);
    expect(body).not.toHaveProperty('lots');
    expect(body).not.toHaveProperty('printedTotals');
    await waitFor(() => expect(screen.queryByText('modifiée')).toBeNull());
  });

  it('without budget:read, says the prices stay with each line — and sends none', async () => {
    state.held = new Set(MAKES);
    api.onPut(PUT).reply(200, { ...draft, proposal: unpriced, version: 4 });
    versioned(unpriced);
    expect(screen.getByText(/Les prix restent attachés à chaque ligne/)).toBeTruthy();
    correct('1.1');
    type('Qté au marché', '0');
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les corrections' }));

    await waitFor(() => expect(api.history.put).toHaveLength(1));
    const body = sent();
    expect(body.items.every((line) => !('unitPrice' in line))).toBe(true);
    expect(body).not.toHaveProperty('amountExclTax');
    expect(body.items[0]!.contractQuantity).toBe(0);
  });

  it('says under its box what the API would refuse — and applies nothing then', () => {
    state.held = new Set(MAKES);
    versioned(unpriced);
    correct('1.1');
    type('Désignation', '   ');
    type('Qté au marché', '-2');
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
    expect(screen.getByText('Le libellé est obligatoire.')).toBeTruthy();
    expect(screen.getByText(/Une quantité de 0 ou plus/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByText('modifiée')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Enregistrer les corrections' })).toBeNull();
  });

  it('marks nothing for a value typed back as it was read, and gives every correction up at once', () => {
    state.held = new Set(MAKES);
    versioned(unpriced);
    correct('1.1');
    type('Unité', 'm²');
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
    expect(screen.queryByText('modifiée')).toBeNull();

    correct('1.1');
    type('Unité', 'm2');
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Corriger le chapitre 2' }));
    type('Libellé du chapitre 2', 'Corps de chaussée');
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
    expect(screen.getAllByText('modifiée')).toHaveLength(2);
    expect(screen.getByText('2 — Corps de chaussée')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Annuler mes modifications' }));
    expect(screen.queryByText('modifiée')).toBeNull();
    expect(screen.getByText('2 — Chaussée')).toBeTruthy();
    expect(row('Décapage').textContent).toContain('m²');
  });

  it('changed meanwhile: says so and reads the draft again, the corrections kept over it', async () => {
    state.held = new Set(MAKES);
    api.onPut(PUT).reply(409, { message: 'x', errors: [{ field: 'version', code: 'form.errors.stale', message: 'x' }] });
    api.onGet(`/dao-imports/${draft.id}`).reply(200, { ...draft, proposal: unpriced, version: 4 });
    // As on the screen: the draft shown is the one its query holds.
    function Screen() {
      const { data } = useDaoImport(draft.id);
      return data?.proposal ? <DaoProposalReview draft={data} proposal={data.proposal} ClientPicker={StubClientPicker} /> : null;
    }
    renderWithProviders(<Screen />);
    await screen.findByText('Décapage');
    correct('1.1');
    type('Unité', 'm2');
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les corrections' }));

    expect(await screen.findByText(/Ce brouillon a changé entre-temps/)).toBeTruthy();
    expect(screen.getByText('modifiée')).toBeTruthy();
    await waitFor(() => expect(api.history.get.filter((call) => call.url === `/dao-imports/${draft.id}`)).toHaveLength(2));
  });

  it('a value refused by the API: its line marked « refusée », said in words', async () => {
    state.held = new Set(MAKES);
    api.onPut(PUT).reply(400, { message: 'x', errors: [{ field: 'items.2.unit', code: 'form.errors.invalid', message: 'x' }] });
    versioned(unpriced);
    correct('1.1');
    type('Unité', 'm2');
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les corrections' }));

    expect(await screen.findByText(/Une valeur a été refusée/)).toBeTruthy();
    expect(within(row('Enrobé')).getByText('refusée')).toBeTruthy();
    expect(screen.queryAllByText('refusée')).toHaveLength(1);
  });

  it('offers no correction to whoever may not make a worksite everywhere, nor on a validated draft', () => {
    state.held = new Set([Permission.BUDGET_READ, Permission.CONTRACT_MANAGE]);
    versioned(priced);
    expect(screen.queryByRole('button', { name: /^Corriger/ })).toBeNull();
    cleanup();

    state.held = new Set(MAKES);
    renderWithProviders(<DaoProposalReview draft={{ ...draft, proposal: unpriced, version: 3, worksiteId: 'ws-1' }} proposal={unpriced} ClientPicker={StubClientPicker} />);
    expect(screen.queryByRole('button', { name: /^Corriger/ })).toBeNull();
    expect(screen.queryByText(/Les prix restent attachés/)).toBeNull();
  });

  it('offers no correction without the version read: the API takes 1 at least, so a 0 is never sent', () => {
    state.held = new Set(MAKES);
    versioned(priced);
    expect(screen.getAllByRole('button', { name: /^Corriger/ }).length).toBeGreaterThan(0);
    cleanup();
    for (const version of [undefined, 0]) {
      renderWithProviders(<DaoProposalReview draft={{ ...draft, proposal: priced, version }} proposal={priced} ClientPicker={StubClientPicker} />);
      expect(screen.queryByRole('button', { name: /^Corriger/ })).toBeNull();
      cleanup();
    }
  });
});
