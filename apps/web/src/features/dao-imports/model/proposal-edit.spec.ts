import { describe, expect, it } from 'vitest';
import { CONTRACT_ITEM_LABEL_MAX, CONTRACT_ITEM_NUMBER_MAX, CONTRACT_ITEM_UNIT_MAX, CONTRACT_QUANTITY_MAX, type IDaoProposal, type IDaoProposedItem } from '@chantia/shared';
import { changedFields, checkItem, checkSectionLabel, edited, hasEdits, NO_EDITS, putOf, typedOf } from './proposal-edit';

const item = (over: Partial<IDaoProposedItem> = {}): IDaoProposedItem => ({ section: '1', number: '1.1', label: 'Décapage', unit: 'm²', contractQuantity: 100, unitPrice: 2_000, source: null, ...over });
const proposal: IDaoProposal = {
  lots: [],
  facts: { label: { value: 'RN7', source: null } },
  amountExclTax: { value: 200_000, source: null },
  sections: [{ number: '1', label: 'Terrassements', source: null }],
  items: [item(), item({ number: '1.2', label: 'Remblai', contractQuantity: 40 })],
  printedTotals: { exclTax: { value: 200_000, source: null }, vat: null, inclTax: null },
};

describe('screen 2 corrections (docs/29)', () => {
  it('applies each change by position over what was read — nothing else moves, the read one untouched', () => {
    const after = edited(proposal, { items: { 1: { contractQuantity: 0 } }, sections: { 0: 'Terrassement général' } });
    expect(after.items[1]).toEqual({ ...proposal.items[1], contractQuantity: 0 });
    expect(after.items[0]).toBe(proposal.items[0]);
    expect(after.sections[0]!.label).toBe('Terrassement général');
    expect(proposal.items[1]!.contractQuantity).toBe(40);
    expect(edited(proposal, NO_EDITS)).toEqual(proposal);
    expect(hasEdits(NO_EDITS)).toBe(false);
  });

  it('marks a field changed only when it differs from what was read — typed back, it is not', () => {
    expect(changedFields(proposal.items[0]!, { label: 'Décapage', unit: 'm2' })).toEqual(['unit']);
    expect(changedFields(proposal.items[0]!, undefined)).toEqual([]);
  });

  it('takes a line as typed — a decimal comma, spaces cleaned — within shared’s bounds', () => {
    expect(typedOf(item({ contractQuantity: 12.5 })).contractQuantity).toBe('12,5');
    expect(checkItem({ number: '  1.1 ', label: ' Décapage ', unit: 'm²', contractQuantity: '12,5' })).toEqual({ edit: { number: '1.1', label: 'Décapage', unit: 'm²', contractQuantity: 12.5 } });
    expect(checkItem({ number: '1.1', label: 'x', unit: 'u', contractQuantity: '0' })).toEqual({ edit: { number: '1.1', label: 'x', unit: 'u', contractQuantity: 0 } });
  });

  it('says what the API would refuse, under its box', () => {
    expect(checkItem({ number: ' ', label: '', unit: 'u'.repeat(CONTRACT_ITEM_UNIT_MAX + 1), contractQuantity: '-1' })).toEqual({
      problems: { number: 'numberRequired', label: 'labelRequired', unit: 'unitTooLong', contractQuantity: 'quantityInvalid' },
    });
    expect(checkItem({ number: '9'.repeat(CONTRACT_ITEM_NUMBER_MAX + 1), label: 'x'.repeat(CONTRACT_ITEM_LABEL_MAX + 1), unit: '', contractQuantity: String(CONTRACT_QUANTITY_MAX + 1) })).toEqual({
      problems: { number: 'numberTooLong', label: 'labelTooLong', unit: 'unitRequired', contractQuantity: 'quantityInvalid' },
    });
    expect(checkItem({ number: '1', label: 'x', unit: 'u', contractQuantity: '1,2345' })).toEqual({ problems: { contractQuantity: 'quantityInvalid' } });
    expect(checkSectionLabel('  ')).toEqual({ problem: 'labelRequired' });
    expect(checkSectionLabel('x'.repeat(CONTRACT_ITEM_LABEL_MAX + 1))).toEqual({ problem: 'labelTooLong' });
    expect(checkSectionLabel(' Chaussée ')).toEqual({ label: 'Chaussée' });
  });

  it('sends the whole proposal at the version read — the amounts only with budget:read, never the reading’s lots or printed totals', () => {
    const withPrices = putOf(4, proposal, true);
    expect(withPrices).toEqual({ version: 4, facts: proposal.facts, amountExclTax: proposal.amountExclTax, sections: proposal.sections, items: proposal.items });
    const without = putOf(4, proposal, false);
    expect(without).not.toHaveProperty('amountExclTax');
    expect(without.items.every((line) => !('unitPrice' in line))).toBe(true);
    expect(without).not.toHaveProperty('lots');
    expect(without).not.toHaveProperty('printedTotals');
  });
});
