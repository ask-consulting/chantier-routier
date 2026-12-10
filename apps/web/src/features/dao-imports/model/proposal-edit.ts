import {
  cleanImportedText,
  CONTRACT_ITEM_LABEL_MAX,
  CONTRACT_ITEM_NUMBER_MAX,
  CONTRACT_ITEM_UNIT_MAX,
  CONTRACT_QUANTITY_MAX,
  normalizeItemNumber,
  saysSomething,
  type IDaoProposal,
  type IDaoProposedItem,
  type IPutDaoProposal,
} from '@chantia/shared';
import { typed } from '@/shared/lib/typed';

/**
 * Screen 2's corrections, before they are saved (docs/29): a line's number,
 * label, unit and quantity, a chapter's label. A line is never added nor taken
 * out — its position is its identity — and a wrong one goes to quantity 0.
 * Kept by position, as the API keeps them: what was read stays beside them,
 * so « Annuler mes modifications » gives it back whole.
 */
export interface ProposalEdits {
  items: Readonly<Record<number, ItemEdit>>;
  sections: Readonly<Record<number, string>>;
}

export type ItemEdit = Partial<Pick<IDaoProposedItem, 'number' | 'label' | 'unit' | 'contractQuantity'>>;

export const NO_EDITS: ProposalEdits = { items: {}, sections: {} };

/** The proposal as corrected: each change over what was read, nothing else moved. */
export function edited(proposal: IDaoProposal, edits: ProposalEdits): IDaoProposal {
  return {
    ...proposal,
    sections: proposal.sections.map((section, index) => (edits.sections[index] === undefined ? section : { ...section, label: edits.sections[index]! })),
    items: proposal.items.map((item, index) => (edits.items[index] ? { ...item, ...edits.items[index] } : item)),
  };
}

export const hasEdits = (edits: ProposalEdits) => Object.keys(edits.items).length > 0 || Object.keys(edits.sections).length > 0;

/** The fields of a line the person changed — compared with what was read, so typing it back marks nothing. */
export function changedFields(read: IDaoProposedItem, edit: ItemEdit | undefined): (keyof ItemEdit)[] {
  if (!edit) {
    return [];
  }
  return (Object.keys(edit) as (keyof ItemEdit)[]).filter((field) => edit[field] !== undefined && edit[field] !== read[field]);
}

/** A line as typed in its row: four boxes, each a string. */
export interface TypedItem {
  number: string;
  label: string;
  unit: string;
  contractQuantity: string;
}

export const typedOf = (item: IDaoProposedItem): TypedItem => ({
  number: item.number,
  label: item.label,
  unit: item.unit,
  contractQuantity: String(item.contractQuantity).replace('.', ','),
});

export type ItemProblem = 'numberRequired' | 'numberTooLong' | 'labelRequired' | 'labelTooLong' | 'unitRequired' | 'unitTooLong' | 'quantityInvalid';

/** Cleaned as the API cleans what it keeps: a text that says something, within its bound. */
const textOf = (value: string, max: number): string | 'empty' | 'tooLong' => {
  const cleaned = cleanImportedText(value).text;
  if (!saysSomething(cleaned)) {
    return 'empty';
  }
  return cleaned.length > max ? 'tooLong' : cleaned;
};

/**
 * A line typed, checked by the bounds `daoProposalOf` holds it to again on
 * the API: what would be refused there is said here, under its box.
 */
export function checkItem(row: TypedItem): { edit: Required<ItemEdit> } | { problems: Partial<Record<keyof TypedItem, ItemProblem>> } {
  const problems: Partial<Record<keyof TypedItem, ItemProblem>> = {};
  const number = textOf(normalizeItemNumber(row.number), CONTRACT_ITEM_NUMBER_MAX);
  const label = textOf(row.label, CONTRACT_ITEM_LABEL_MAX);
  const unit = textOf(row.unit, CONTRACT_ITEM_UNIT_MAX);
  const quantity = typed(row.contractQuantity, 0);
  if (number === 'empty' || number === 'tooLong') {
    problems.number = number === 'empty' ? 'numberRequired' : 'numberTooLong';
  }
  if (label === 'empty' || label === 'tooLong') {
    problems.label = label === 'empty' ? 'labelRequired' : 'labelTooLong';
  }
  if (unit === 'empty' || unit === 'tooLong') {
    problems.unit = unit === 'empty' ? 'unitRequired' : 'unitTooLong';
  }
  if (quantity === null || quantity > CONTRACT_QUANTITY_MAX) {
    problems.contractQuantity = 'quantityInvalid';
  }
  if (Object.keys(problems).length > 0) {
    return { problems };
  }
  return { edit: { number: number as string, label: label as string, unit: unit as string, contractQuantity: quantity as number } };
}

/** A chapter's label typed: the line's own bound, as `daoProposalOf` holds it. */
export function checkSectionLabel(typedLabel: string): { label: string } | { problem: 'labelRequired' | 'labelTooLong' } {
  const label = textOf(typedLabel, CONTRACT_ITEM_LABEL_MAX);
  return label === 'empty' ? { problem: 'labelRequired' } : label === 'tooLong' ? { problem: 'labelTooLong' } : { label };
}

/**
 * `PUT …/proposal`: the whole proposal as corrected, at the version read.
 * Without `budget:read` on every worksite the amounts are left out — the API
 * ignores them then, and takes the prices it keeps back by position. `lots`
 * and `printedTotals` are the reading's, never sent.
 */
export function putOf(version: number, proposal: IDaoProposal, withPrices: boolean): IPutDaoProposal {
  return {
    version,
    facts: proposal.facts,
    ...(withPrices ? { amountExclTax: proposal.amountExclTax ?? null } : {}),
    sections: proposal.sections,
    items: proposal.items.map((item) => {
      if (withPrices) {
        return item;
      }
      const { unitPrice: _unseen, ...rest } = item;
      return rest;
    }),
  };
}
