import { describe, expect, it } from 'vitest';
import { DAO_PROPOSAL_WARNINGS, DAO_RESUME_SHOWN_WITHOUT_BUDGET, type IDaoProposal } from '@chantia/shared';
import type { DaoImportRecord } from '../domain/dao-import.port';
import { csvDinars, csvNumber } from '@chantia/shared';
import { bordereauCsv, daoResume } from './dao-export';

const PDF = { id: 'f-pdf', storageKey: 'org/secret/key.pdf', kind: 'pdf' as const, contentType: 'application/pdf', size: 10, originalName: 'CPS.pdf', pages: 40, truncated: false };
const record = (over: Partial<DaoImportRecord> = {}): DaoImportRecord => ({
  id: 'd1', createdById: 'u1', createdByName: 'Amel', status: 'ready', failure: null, attempts: 1, lot: null, proposal: null, itemCount: 2, version: 1,
  validateRequestId: null, validateDigest: null,
  worksiteId: null, validatedAt: null, createdAt: new Date('2026-12-01T08:00:00Z'), files: [PDF], ...over,
});
const proposal: IDaoProposal = {
  lots: [],
  facts: { label: { value: 'RN7', source: { fileId: 'f-pdf', page: 3 } }, vatPermille: { value: 190, source: null } },
  amountExclTax: { value: 1_200_500, source: { fileId: 'gone', page: 1 } },
  sections: [{ number: 'I', label: 'Terrassements', source: null }],
  items: [
    { section: 'I', number: '1.1', label: 'Déblai; en "masse"', unit: 'm3', contractQuantity: 1200.5, unitPrice: 1000, source: null },
    { section: null, number: '-2', label: '=SUM(A1)', unit: 'ff', contractQuantity: 1, unitPrice: null, source: null },
  ],
};

describe('the numbers of the CSV', () => {
  it.each([[1200.5, '1200,5'], [1_000_000, '1000000'], [1e-7, '0,0000001'], [0, '0']])('writes %d as %s', (value, text) => {
    expect(csvNumber(value)).toBe(text);
  });
  it.each([[1_234_567, '1234,567'], [5, '0,005'], [0, '0,000'], [-1500, '-1,500']])('writes %d millimes as %s dinars', (value, text) => {
    expect(csvDinars(value)).toBe(text);
  });
});

describe('bordereauCsv', () => {
  it('writes the fixed columns, text cells neutralised, numbers as numbers — no price without budget:read', () => {
    expect(bordereauCsv(proposal, false)).toBe(
      '\uFEFFchapitre;numero;designation;unite;quantite\r\n' + 'I;1.1;"Déblai; en ""masse""";m3;1200,5\r\n' + ";'-2;'=SUM(A1);ff;1\r\n",
    );
  });
  it('adds the price and the line amount with it — empty cells where a price is missing', () => {
    const [, first, second] = bordereauCsv(proposal, true).split('\r\n');
    expect(first).toBe('I;1.1;"Déblai; en ""masse""";m3;1200,5;1,000;1200,500');
    expect(second).toBe(";'-2;'=SUM(A1);ff;1;;");
  });
});

describe('daoResume', () => {
  const at = new Date('2026-12-10T09:00:00Z');
  it('says each source by its file’s name and unit, never its storage key; a source of no file kept is null', () => {
    const resume = daoResume(record(), proposal, true, at);
    expect(resume.facts.label).toEqual({ value: 'RN7', source: { fileId: 'f-pdf', fileName: 'CPS.pdf', page: 3, unit: 'page' } });
    expect(resume).toMatchObject({ withPrices: true, amountExclTax: { value: 1_200_500, source: null }, totals: { exclTax: null }, sectionCount: 1, itemCount: 2, exportedAt: '2026-12-10T09:00:00.000Z' });
    expect(resume.files).toEqual([{ id: 'f-pdf', name: 'CPS.pdf', kind: 'pdf', pages: 40, truncated: false }]);
    expect(JSON.stringify(resume)).not.toContain('secret');
  });
  it('carries no amount, total nor warning about money without budget:read', () => {
    const resume = daoResume(record(), proposal, false, at);
    // shared's list of what shows is the guard: nothing else, whatever daoResume builds.
    expect(Object.keys(resume).sort()).toEqual([...DAO_RESUME_SHOWN_WITHOUT_BUDGET, 'withPrices'].sort());
    expect(resume.withPrices).toBe(false);
    expect(Object.keys(resume)).not.toEqual(expect.arrayContaining(['amountExclTax']));
    expect('totals' in resume).toBe(false);
    expect(resume.warnings.map((warning) => warning.code)).not.toContain(DAO_PROPOSAL_WARNINGS.missingPrice);
    expect(daoResume(record(), proposal, true, at).warnings.map((warning) => warning.code)).toContain(DAO_PROPOSAL_WARNINGS.missingPrice);
  });
});
