import { describe, expect, it } from 'vitest';
import { CONTRACT_IMPORT_LIMITS } from '../contract/contract-import';
import { DAO_IMPORT_LIMITS, daoSourceUnit } from '../interfaces/dao-import.interface';
import type { IDaoProposal } from '../interfaces/dao-import.interface';
import { DAO_PROPOSAL_WARNINGS as W, daoProposalOf, daoProposalWarnings, daoProposalWithoutAmounts, duplicateItemNumbers, type IDaoProposalFile } from './dao-proposal';

/** A tender of the same shape as a real one, made up: no real data. */
const FILES: IDaoProposalFile[] = [
  { id: 'f-pdf', kind: 'pdf', pages: 12 },
  { id: 'f-docx', kind: 'docx', pages: 4 },
  { id: 'f-docx-unread', kind: 'docx', pages: null },
  { id: 'f-xlsx', kind: 'xlsx', pages: null },
];
const at = (page: number) => ({ fileId: 'f-pdf', page });
const LS = String.fromCodePoint(0x2028);
const RLM = String.fromCodePoint(0x200f);

function answer(): Record<string, unknown> {
  return {
    lots: ['Lot 1', 'Lot 2'],
    facts: {
      label: { value: `Route${LS}d'essai  ${RLM}de Test`, source: at(1) },
      tenderNumber: { value: 'AO 01/2099', source: at(1) },
      durationDays: { value: 180, source: at(4) },
      vatPermille: { value: 190, source: at(5) },
      priceRevision: { value: false, source: null },
      warrantyMonths: { value: null, source: at(6) },
    },
    amountExclTax: { value: 79_767_500, source: at(11) },
    sections: [{ number: ' 1 ', label: 'Terrassements', source: at(8) }],
    items: [
      { section: '1', number: '1.1', label: 'Déblai', unit: 'm³', contractQuantity: 1250.5, unitPrice: 12_500, source: at(8) },
      { section: null, number: '2', label: 'Installation', unit: 'ff', contractQuantity: 1, unitPrice: null, source: null },
    ],
    printedTotals: { exclTax: { value: 79_767_500, source: at(11) }, vat: null },
  };
}

function refusedPath(value: unknown, files = FILES): string | undefined {
  const check = daoProposalOf(value, files);
  return 'refused' in check ? check.refused : undefined;
}

/** The answer, with the value at `path` (« items.0.source ») set: a test changes one thing at a time. */
function changed(path: string, value: unknown): Record<string, unknown> {
  const raw = answer();
  const keys = path.split('.');
  const last = keys.pop() as string;
  const parent = keys.reduce<Record<string, unknown>>((node, key) => node[key] as Record<string, unknown>, raw);
  parent[last] = value;
  return raw;
}

describe('a tender file’s reading, checked before it is kept (docs/29)', () => {
  it('builds the proposal anew from what it knows: texts cleaned, numbers normalized, the rest left behind', () => {
    const raw = changed('items.0.extra', 'kept nowhere');
    raw.injected = 'kept nowhere';
    (raw.facts as Record<string, unknown>).notAFact = { value: 'kept nowhere', source: null };
    const check = daoProposalOf(raw, FILES);
    expect(check).toEqual({
      proposal: {
        lots: ['Lot 1', 'Lot 2'],
        facts: {
          label: { value: "Route d'essai de Test", source: at(1) },
          tenderNumber: { value: 'AO 01/2099', source: at(1) },
          durationDays: { value: 180, source: at(4) },
          vatPermille: { value: 190, source: at(5) },
          priceRevision: { value: false, source: null },
        },
        amountExclTax: { value: 79_767_500, source: at(11) },
        sections: [{ number: '1', label: 'Terrassements', source: at(8) }],
        items: [
          { section: '1', number: '1.1', label: 'Déblai', unit: 'm³', contractQuantity: 1250.5, unitPrice: 12_500, source: at(8) },
          { section: null, number: '2', label: 'Installation', unit: 'ff', contractQuantity: 1, unitPrice: null, source: null },
        ],
        printedTotals: { exclTax: { value: 79_767_500, source: at(11) }, vat: null, inclTax: null },
      },
    });
    expect(JSON.stringify(check)).not.toContain('kept nowhere');
  });

  it('leaves out what was not found, and gives null amounts when none was read', () => {
    const check = daoProposalOf({ facts: { label: null } }, FILES);
    expect(check).toEqual({
      proposal: { lots: [], facts: {}, amountExclTax: null, sections: [], items: [], printedTotals: { exclTax: null, vat: null, inclTax: null } },
    });
  });

  it('refuses a source on a page the file does not have, on a file of no draft, or on a file whose pages are not counted', () => {
    expect(refusedPath(changed('items.0.source', at(13)))).toBe('items.0.source.page');
    expect(refusedPath(changed('items.0.source', at(0)))).toBe('items.0.source.page');
    expect(refusedPath(changed('facts.label.source', { fileId: 'f-other', page: 1 }))).toBe('facts.label.source.fileId');
    expect(refusedPath(changed('amountExclTax.source', at(2.5)))).toBe('amountExclTax.source.page');
  });

  it('counts a source by its file’s unit: a PDF’s page, a Word document’s part, the Excel alone', () => {
    const items = (source: unknown) => {
      const read = daoProposalOf(changed('items.0.source', source), FILES);
      return 'proposal' in read ? read.proposal.items[0]!.source : read.refused;
    };
    expect(items({ fileId: 'f-docx', page: 4 })).toEqual({ fileId: 'f-docx', page: 4 });
    expect(items({ fileId: 'f-docx', page: 5 })).toBe('items.0.source.page');
    expect(items({ fileId: 'f-docx-unread', page: 1 })).toBe('items.0.source.fileId');
    expect(items({ fileId: 'f-xlsx', page: null })).toEqual({ fileId: 'f-xlsx', page: null });
    expect(items({ fileId: 'f-xlsx' })).toEqual({ fileId: 'f-xlsx', page: null });
    expect(items({ fileId: 'f-xlsx', page: 1 })).toBe('items.0.source.page');
    expect(items({ fileId: 'f-pdf', page: null })).toBe('items.0.source.page');
    expect([daoSourceUnit('pdf'), daoSourceUnit('docx'), daoSourceUnit('doc'), daoSourceUnit('xlsx')]).toEqual(['page', 'part', 'part', 'none']);
  });

  it('refuses a text past its bound, or one that says nothing once cleaned', () => {
    expect(refusedPath(changed('items.0.label', 'x'.repeat(501)))).toBe('items.0.label');
    expect(refusedPath(changed('items.0.unit', 'x'.repeat(13)))).toBe('items.0.unit');
    expect(refusedPath(changed('facts.tenderNumber.value', 'x'.repeat(101)))).toBe('facts.tenderNumber.value');
    expect(refusedPath(changed('lots.1', ` ${RLM}${LS} `))).toBe('lots.1');
    expect(refusedPath(changed('items.1.number', 2))).toBe('items.1.number');
  });

  it('refuses a number outside the sheet’s or the schedule’s bounds', () => {
    expect(refusedPath(changed('items.0.contractQuantity', 1.2345))).toBe('items.0.contractQuantity');
    expect(refusedPath(changed('items.0.contractQuantity', -1))).toBe('items.0.contractQuantity');
    expect(refusedPath(changed('items.0.contractQuantity', '12'))).toBe('items.0.contractQuantity');
    expect(refusedPath(changed('items.0.unitPrice', 12.5))).toBe('items.0.unitPrice');
    expect(refusedPath(changed('items.0.unitPrice', 900_000_001))).toBe('items.0.unitPrice');
    expect(refusedPath(changed('facts.vatPermille.value', 1001))).toBe('facts.vatPermille.value');
    expect(refusedPath(changed('facts.durationDays.value', 0))).toBe('facts.durationDays.value');
    expect(refusedPath(changed('facts.priceRevision.value', 'non'))).toBe('facts.priceRevision.value');
    expect(refusedPath(changed('facts.orderToStartDate', { value: '2099-02-30', source: null }))).toBe('facts.orderToStartDate.value');
    expect(refusedPath(changed('amountExclTax.value', 1_000_000_000_001))).toBe('amountExclTax.value');
    expect(refusedPath(changed('printedTotals.vat', { value: -1, source: null }))).toBe('printedTotals.vat.value');
  });

  it('accepts a date that exists', () => {
    const check = daoProposalOf(changed('facts.orderToStartDate', { value: '2096-02-29', source: null }), FILES);
    expect('proposal' in check && check.proposal.facts.orderToStartDate).toEqual({ value: '2096-02-29', source: null });
  });

  it('refuses more chapters, lines or lots than an import reads', () => {
    const line = answer().items as unknown[];
    expect(refusedPath(changed('items', Array.from({ length: CONTRACT_IMPORT_LIMITS.rows + 1 }, () => line[1])))).toBe('items');
    expect(
      refusedPath(changed('sections', Array.from({ length: CONTRACT_IMPORT_LIMITS.sections + 1 }, (_, index) => ({ number: `${index}`, label: 'C' })))),
    ).toBe('sections');
    expect(refusedPath(changed('lots', Array.from({ length: DAO_IMPORT_LIMITS.lots + 1 }, () => 'Lot')))).toBe('lots');
  });

  it('refuses a line under a chapter not listed, and a chapter listed twice', () => {
    expect(refusedPath(changed('items.0.section', '9'))).toBe('items.0.section');
    expect(refusedPath(changed('sections.1', { number: '1', label: 'Encore' }))).toBe('sections.1.number');
  });

  it('refuses an answer of another shape', () => {
    expect(refusedPath(null)).toBe('answer');
    expect(refusedPath([])).toBe('answer');
    expect(refusedPath(changed('items', {}))).toBe('items');
    expect(refusedPath(changed('facts', []))).toBe('facts');
    expect(refusedPath(changed('items.0', 'Déblai'))).toBe('items.0');
    expect(refusedPath(changed('facts.label', 'Route'))).toBe('facts.label');
  });
});

describe('the line numbers proposed twice (docs/29)', () => {
  it('names each once, with the indexes of its lines, however it was spaced', () => {
    const numbers = ['1.1', '1.2', ' 1.1', '2', '1.2', '1.1'].map((number) => ({ number }));
    expect([...duplicateItemNumbers(numbers)]).toEqual([
      ['1.1', [0, 2, 5]],
      ['1.2', [1, 4]],
    ]);
    expect(duplicateItemNumbers([{ number: '1' }, { number: '2' }]).size).toBe(0);
  });
});

describe('a proposal shown without budget:read (docs/29)', () => {
  const source = { fileId: 'f-pdf', page: 3 };
  const full: IDaoProposal = {
    lots: ['Lot 1'],
    facts: { durationDays: { value: 180, source }, vatPermille: { value: 190, source }, warrantyMonths: { value: 12, source } },
    amountExclTax: { value: 79_767_500, source },
    sections: [{ number: '1', label: 'Terrassements', source }],
    items: [{ section: '1', number: '1.1', label: 'Déblai', unit: 'm³', contractQuantity: 2.5, unitPrice: 12_345, source }],
    printedTotals: { exclTax: { value: 79_767_500, source }, vat: null, inclTax: null },
  };

  /** Every number of a value, with its path: what a reader without budget:read would see. */
  function numbers(value: unknown, path = ''): string[] {
    if (typeof value === 'number') {
      return [path];
    }
    if (value && typeof value === 'object') {
      return Object.entries(value).flatMap(([key, inner]) => numbers(inner, path ? `${path}.${key}` : key));
    }
    return [];
  }

  it('keeps the listed fields only: no amount, and no number but the facts, quantities and pages', () => {
    const shown = daoProposalWithoutAmounts(full);
    expect(shown).not.toHaveProperty('amountExclTax');
    expect(shown).not.toHaveProperty('printedTotals');
    expect(shown.items[0]).not.toHaveProperty('unitPrice');
    const allowed = /^(facts\.\w+\.value|items\.\d+\.contractQuantity|.*\.source\.page)$/;
    expect(numbers(shown).filter((path) => !allowed.test(path))).toEqual([]);
    expect(numbers(shown)).toContain('items.0.contractQuantity');
  });

  it('drops a field it does not list, wherever it comes', () => {
    const grown = {
      ...full,
      facts: { ...full.facts, guaranteeAmount: { value: 1_000_000, source } },
      discount: 5,
      sections: [{ ...full.sections[0]!, total: 9 }],
      items: [{ ...full.items[0]!, totalPrice: 30_862 }],
    } as unknown as IDaoProposal;
    expect(numbers(daoProposalWithoutAmounts(grown)).filter((path) => /discount|total|guarantee/i.test(path))).toEqual([]);
  });
});

describe('what screen 2 shows before validating (docs/29)', () => {
  const item = (number: string, contractQuantity: number, unitPrice: number | null, source = at(2)) => ({ section: null, number, label: `Article ${number}`, unit: 'm3', contractQuantity, unitPrice, source });
  // 10 × 1 500 000 + 4 × 250 000 = 16 000 000 millimes before tax; 19 % is 3 040 000.
  const proposal = (): IDaoProposal => ({
    lots: [],
    facts: { vatPermille: { value: 190, source: at(1) }, durationDays: { value: 120, source: at(1) } },
    amountExclTax: { value: 16_000_000, source: at(1) },
    sections: [],
    items: [item('1', 10, 1_500_000), item('2', 4, 250_000)],
    printedTotals: { exclTax: { value: 16_000_000, source: at(3) }, vat: { value: 3_040_000, source: at(3) }, inclTax: { value: 19_040_000, source: at(3) } },
  });

  it('has nothing to say on a proposal that adds up and says where each value was read', () => {
    expect(daoProposalWarnings(proposal(), { withPrices: true })).toEqual([]);
  });

  it('says each number twice with its lines, the lines at zero and those read without a source', () => {
    const read = proposal();
    read.items = [item('1', 10, 1_500_000), item('1 ', 0, 0), item('2', 4, 250_000, null as never), item('2', 0, 0)];
    read.facts.durationDays = { value: 120, source: null };
    expect(daoProposalWarnings(read, { withPrices: false })).toEqual([
      { code: W.duplicateNumber, items: [0, 1] },
      { code: W.duplicateNumber, items: [2, 3] },
      { code: W.zeroQuantity, items: [1, 3] },
      { code: W.noSource, field: 'facts.durationDays' },
      { code: W.noSource, items: [2] },
    ]);
  });

  it('under budget:read, says a total or the amount that does not add up, with both figures, and a line without a price', () => {
    const read = proposal();
    read.items = [item('1', 10, 1_500_000), item('2', 4, 250_001), item('3', 1, null)];
    expect(daoProposalWarnings(read, { withPrices: true })).toEqual([{ code: W.missingPrice, items: [2] }]);
    read.items = [item('1', 10, 1_500_000), item('2', 4, 250_001)];
    expect(daoProposalWarnings(read, { withPrices: true })).toEqual([
      { code: W.totalMismatch, field: 'exclTax', params: { printed: 16_000_000, computed: 16_000_004 } },
      { code: W.totalMismatch, field: 'vat', params: { printed: 3_040_000, computed: 3_040_001 } },
      { code: W.totalMismatch, field: 'inclTax', params: { printed: 19_040_000, computed: 19_040_005 } },
      { code: W.amountMismatch, params: { printed: 16_000_000, computed: 16_000_004 } },
    ]);
  });

  it('without budget:read, says nothing that touches an amount, even when the proposal holds one', () => {
    const read = proposal();
    read.items = [item('1', 10, 1_500_000), item('2', 4, 250_001), item('3', 1, null)];
    expect(daoProposalWarnings(read, { withPrices: false })).toEqual([]);
  });
});
