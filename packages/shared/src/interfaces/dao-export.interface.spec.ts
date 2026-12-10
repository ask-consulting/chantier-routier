import { describe, expect, it } from 'vitest';
import { DAO_PROPOSAL_WARNINGS } from '../dao/dao-proposal';
import {
  csvTextCell,
  DAO_EXPORT_COLUMNS,
  DAO_EXPORT_CSV,
  DAO_EXPORT_PRICE_COLUMNS,
  DAO_RESUME_SHOWN_WITHOUT_BUDGET,
  daoResumeWithoutAmounts,
  type IDaoResumeWithPrices,
} from './dao-export.interface';

describe('a text cell of the CSV', () => {
  it.each([
    ['=HYPERLINK("x")', `"'=HYPERLINK(""x"")"`],
    ['+216 71 000 000', "'+216 71 000 000"],
    ['-5', "'-5"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['\tTab', "'\tTab"],
    ['\rCR', `"'\rCR"`],
  ])('neutralizes a formula’s start: %j', (text, cell) => {
    expect(csvTextCell(text)).toBe(cell);
  });

  it.each([
    ['Déblai en terrain meuble', 'Déblai en terrain meuble'],
    ['Béton; dosé à 350', '"Béton; dosé à 350"'],
    ['Buse « 600 » "type A"', '"Buse « 600 » ""type A"""'],
    ['Deux\nlignes', '"Deux\nlignes"'],
    ['طريق', 'طريق'],
    ['', ''],
    ['1=1', '1=1'],
  ])('quotes only what must be: %j', (text, cell) => {
    expect(csvTextCell(text)).toBe(cell);
  });
});

describe('the CSV’s form', () => {
  it('has fixed columns, prices after them, as a French Excel opens it', () => {
    expect([...DAO_EXPORT_COLUMNS, ...DAO_EXPORT_PRICE_COLUMNS]).toEqual(['chapitre', 'numero', 'designation', 'unite', 'quantite', 'prix_unitaire', 'montant']);
    expect([...DAO_EXPORT_CSV.bom].map((char) => char.codePointAt(0))).toEqual([0xfeff]);
    expect(DAO_EXPORT_CSV).toMatchObject({ separator: ';', decimal: ',', lineEnd: '\r\n' });
  });
});

describe('a text cell, safe on its own', () => {
  it.each([
    [' =1+1', 'the head after a space'],
    ['\u3000=1', 'after an ideographic space'],
    ['\u00A0=1', 'after a no-break space'],
    ['\u200B=1', 'after a zero-width space'],
    ['\uFEFF=1', 'after a BOM'],
    ['\u00AD=1', 'after a soft hyphen'],
    ['\uFF1DHYPERLINK(1)', 'a full-width equals sign'],
    ['\uFE661', 'a small equals sign'],
    ['\u22125', 'a minus sign'],
    ['\n=1', 'a line break first'],
  ])('neutralizes %j — %s — and keeps the text written', (text) => {
    const cell = csvTextCell(text);
    const unquoted = cell.startsWith('"') ? cell.slice(1, -1).replace(/""/g, '"') : cell;
    expect(unquoted).toBe(`'${text}`);
  });

  it.each(['RN7 ' + '\u2014 =1', 'a\u200B=1', '\u20105', '1\u22122'])('leaves %j as it is: no formula at its head', (text) => {
    expect(csvTextCell(text)).toBe(text);
  });
});

describe('resume.json without budget:read', () => {
  const priced: IDaoResumeWithPrices = {
    format: 'chantia.dao-resume',
    formatVersion: 1,
    withPrices: true,
    draftId: 'd1',
    exportedAt: '2026-12-10T10:00:00.000Z',
    worksiteId: null,
    lot: null,
    files: [{ id: 'f1', name: 'ccap.pdf', kind: 'pdf', pages: 40, truncated: false }],
    facts: { label: { value: 'RN7', source: { fileId: 'f1', fileName: 'ccap.pdf', page: 1, unit: 'page' } } },
    sectionCount: 2,
    itemCount: 9,
    amountExclTax: { value: 50_000_000, source: null },
    totals: { exclTax: 50_000_000, vat: 9_500_000, inclTax: 59_500_000 },
    warnings: [
      { code: DAO_PROPOSAL_WARNINGS.zeroQuantity, items: [3] },
      { code: DAO_PROPOSAL_WARNINGS.missingPrice, items: [4] },
      { code: DAO_PROPOSAL_WARNINGS.totalMismatch, field: 'exclTax', params: { printed: 1, computed: 2 } },
      { code: DAO_PROPOSAL_WARNINGS.amountMismatch, params: { printed: 1, computed: 2 } },
    ],
  };

  it('keeps every field but the amounts, and no warning about money', () => {
    const shown = daoResumeWithoutAmounts(priced);
    expect(Object.keys(shown).sort()).toEqual([...DAO_RESUME_SHOWN_WITHOUT_BUDGET, 'withPrices'].sort());
    expect(shown.withPrices).toBe(false);
    expect(shown.warnings).toEqual([{ code: DAO_PROPOSAL_WARNINGS.zeroQuantity, items: [3] }]);
    expect(JSON.stringify(shown)).not.toMatch(/50000000|9500000|amountExclTax|totals/);
  });

  it('sorts every field of a priced resume: shown, or hidden for its money', () => {
    expect(Object.keys(priced).filter((key) => !(DAO_RESUME_SHOWN_WITHOUT_BUDGET as readonly string[]).includes(key)).sort()).toEqual(['amountExclTax', 'totals', 'withPrices']);
  });
});
