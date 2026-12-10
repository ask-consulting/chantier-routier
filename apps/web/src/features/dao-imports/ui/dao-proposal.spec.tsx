import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contractTotals, Permission, type IDaoImport, type IDaoProposal, type IDaoProposedItem } from '@chantia/shared';
import { renderWithProviders } from '@/test/render';
import { DaoProposalReview } from './dao-proposal';

const state = vi.hoisted(() => ({ held: new Set<string>() }));
vi.mock('@/features/auth', () => ({
  usePermissionEverywhere: (permission: string) => state.held.has(permission),
}));
beforeEach(() => {
  state.held = new Set([Permission.BUDGET_READ]);
});
afterEach(cleanup);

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

const view = (proposal: IDaoProposal) => renderWithProviders(<DaoProposalReview draft={{ ...draft, proposal }} proposal={proposal} />);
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
