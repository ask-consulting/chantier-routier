import { describe, expect, it } from 'vitest';
import type { IDaoProposal } from '@chantia/shared';
import { holdsPrices, validationDigest, validationPlan, validationVerdict, type DaoValidationState } from './dao-validation';

const READY: DaoValidationState = { status: 'ready', worksiteId: null, version: 3, validateRequestId: null, validateDigest: null };
const ASKED = { requestId: 'k-1', digest: 'd-1', version: 3 };

const PROPOSAL: IDaoProposal = {
  lots: [],
  facts: {
    durationDays: { value: 240, source: { fileId: 'pdf', page: 4 } },
    lot: { value: 'Lot 2', source: { fileId: 'docx', page: 9 } },
    tenderNumber: { value: 'AO-12', source: { fileId: 'xlsx', page: null } },
    warrantyMonths: { value: 12, source: { fileId: 'elsewhere', page: 1 } },
  },
  amountExclTax: { value: 50_000, source: { fileId: 'pdf', page: 7 } },
  sections: [{ number: '1', label: 'Terrassements', source: null }],
  items: [
    { section: '1', number: '1.1', label: 'Déblai', unit: 'm3', contractQuantity: 100, unitPrice: 500, source: null },
    { section: null, number: '2', label: 'Divers', unit: 'u', contractQuantity: 1, unitPrice: null, source: null },
  ],
  printedTotals: { exclTax: null, vat: null, inclTax: null },
};
const FILES = [
  { id: 'pdf', kind: 'pdf' as const },
  { id: 'docx', kind: 'docx' as const },
  { id: 'xlsx', kind: 'xlsx' as const },
];

describe('a tender file’s validation, by the draft’s state', () => {
  it('goes on a draft ready, at the version read', () => {
    expect(validationVerdict(READY, ASKED)).toEqual({ go: true });
  });

  it('says a draft validated before anything else — its own key and body find its worksite again', () => {
    const made = { ...READY, status: 'reading', version: 9, worksiteId: 'w-1', validateRequestId: 'k-1', validateDigest: 'd-1' };
    expect(validationVerdict(made, ASKED)).toEqual({ replay: 'w-1' });
    expect(validationVerdict(made, { ...ASKED, digest: 'd-2' })).toEqual({ refused: 'requestIdTaken' });
    expect(validationVerdict(made, { ...ASKED, requestId: 'k-2' })).toEqual({ refused: 'alreadyValidated' });
  });

  it('refuses a draft not ready, then one changed meanwhile', () => {
    expect(validationVerdict({ ...READY, status: 'failed', version: 1 }, ASKED)).toEqual({ refused: 'notReady' });
    expect(validationVerdict(READY, { ...ASKED, version: 2 })).toEqual({ refused: 'stale' });
  });
});

describe('the fingerprint of a validation’s body', () => {
  const body = { requestId: 'k-1', version: 1, worksiteName: 'RN7', worksiteCode: 'AO-1' };

  it('is the same for the same body, whatever its key, and a client absent is a client null', () => {
    expect(validationDigest(body)).toMatch(/^[0-9a-f]{64}$/);
    expect(validationDigest({ ...body, requestId: 'k-2' })).toBe(validationDigest(body));
    expect(validationDigest({ ...body, clientId: null })).toBe(validationDigest(body));
  });

  it('changes with each field', () => {
    const seen = new Set([body, { ...body, version: 2 }, { ...body, worksiteName: 'RN8' }, { ...body, worksiteCode: 'AO-2' }, { ...body, clientId: 'c-1' }].map(validationDigest));
    expect(seen.size).toBe(5);
  });
});

describe('what a validation writes, from the proposal kept', () => {
  it('holds prices with an amount or a single price', () => {
    expect(holdsPrices(PROPOSAL)).toBe(true);
    const none = { ...PROPOSAL, amountExclTax: null, items: PROPOSAL.items.map((item) => ({ ...item, unitPrice: null })) };
    expect(holdsPrices(none)).toBe(false);
    expect(holdsPrices({ ...none, amountExclTax: { value: 1, source: null } })).toBe(true);
    expect(holdsPrices({ ...none, items: [{ ...none.items[0]!, unitPrice: 1 }] })).toBe(true);
  });

  it('keeps a PDF’s and a Word document’s sources — never the Excel’s, nor a file not the draft’s', () => {
    const plan = validationPlan(PROPOSAL, FILES, 'RN7');
    expect(plan.sources).toEqual([
      { field: 'lot', draftFileId: 'docx', page: 9 },
      { field: 'durationDays', draftFileId: 'pdf', page: 4 },
      { field: 'amountExclTax', draftFileId: 'pdf', page: 7 },
    ]);
    expect(plan.facts).toMatchObject({ label: 'RN7', durationDays: 240, lot: 'Lot 2', tenderNumber: 'AO-12', warrantyMonths: 12, vatPermille: null });
    expect(plan.amountExclTax).toBe(50_000);
  });

  it('takes the contract’s label over the worksite’s name, and no amount’s source without an amount', () => {
    const plan = validationPlan({ ...PROPOSAL, facts: { label: { value: 'Réfection', source: null } }, amountExclTax: { value: null as never, source: { fileId: 'pdf', page: 1 } } }, FILES, 'RN7');
    expect(plan.facts.label).toBe('Réfection');
    expect(plan.amountExclTax).toBeNull();
    expect(plan.sources).toEqual([]);
  });

  it('writes the chapters by their number and the lines in their order, a price only when there is one', () => {
    const plan = validationPlan(PROPOSAL, FILES, 'RN7');
    expect(plan.sections).toEqual([{ key: '1', number: '1', label: 'Terrassements', row: 1 }]);
    expect(plan.lines).toEqual([
      { row: 1, number: '1.1', label: 'Déblai', unit: 'm3', contractQuantity: 100, unitPrice: 500, sectionKey: '1' },
      { row: 2, number: '2', label: 'Divers', unit: 'u', contractQuantity: 1, sectionKey: null },
    ]);
  });
});
