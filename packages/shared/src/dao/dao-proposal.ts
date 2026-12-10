import { CONTRACT_IMPORT_LIMITS, decimalsOf } from '../contract/contract-import';
import { contractTotals } from '../contract/contract-totals';
import { CONTRACT_ITEM_LABEL_MAX, CONTRACT_ITEM_NUMBER_MAX, CONTRACT_ITEM_UNIT_MAX, CONTRACT_QUANTITY_MAX, CONTRACT_UNIT_PRICE_MAX, normalizeItemNumber } from '../contract/contract-rules';
import { DAO_IMPORT_LIMITS, daoSourceUnit, type DaoImportFileKind, type DaoProposalFacts, type IDaoProposal, type IDaoProposedItem, type IDaoProposedSection, type IDaoProposedValue, type IDaoSource } from '../interfaces/dao-import.interface';
import type { IContractTotals } from '../interfaces/contract-import.interface';
import { WORKSITE_CONTRACT_LIMITS as LIMITS, type WorksiteContractFactField } from '../interfaces/worksite-contract.interface';
import { QUANTITY_DECIMALS } from '../planning/materials';
import { cleanImportedText } from '../text/clean-text';
import { saysSomething } from '../text/says-something';

/** A file of the draft a source may name: a PDF or a Word document whose pages or parts were counted, or the Excel. */
export interface IDaoProposalFile {
  id: string;
  kind: DaoImportFileKind;
  pages: number | null;
}

/**
 * Where the answer was refused — a path such as `items.3.source.page`, never
 * what it held: it may be logged.
 */
export type DaoProposalCheck = { proposal: IDaoProposal } | { refused: string };

/** A printed total: up to the amount bound with its tax, past it. */
const TOTAL_MAX = 2 * LIMITS.amountExclTax;

class Refused {
  constructor(readonly path: string) {}
}

function refuse(path: string): never {
  throw new Refused(path);
}

function record(value: unknown, path: string): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : refuse(path);
}

function list(value: unknown, max: number, path: string): unknown[] {
  return Array.isArray(value) && value.length <= max ? value : refuse(path);
}

/** A text read: cleaned as an imported cell, saying something, within its bound. */
function text(value: unknown, max: number, path: string): string {
  if (typeof value !== 'string') {
    return refuse(path);
  }
  const cleaned = cleanImportedText(value).text;
  return saysSomething(cleaned) && cleaned.length <= max ? cleaned : refuse(path);
}

function whole(value: unknown, min: number, max: number, path: string): number {
  return Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max ? (value as number) : refuse(path);
}

function day(value: unknown, path: string): string {
  const match = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!match) {
    return refuse(path);
  }
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value ? value : refuse(path);
}

const permille = (value: unknown, path: string) => whole(value, LIMITS.permilleMin, LIMITS.permille, path);

/** Each fact of the sheet, read by the sheet's own bounds. */
const FACTS: { [K in WorksiteContractFactField]: (value: unknown, path: string) => NonNullable<DaoProposalFacts[K]>['value'] } = {
  label: (value, path) => text(value, LIMITS.label, path),
  tenderNumber: (value, path) => text(value, LIMITS.tenderNumber, path),
  lot: (value, path) => text(value, LIMITS.lot, path),
  durationDays: (value, path) => whole(value, LIMITS.durationDaysMin, LIMITS.durationDays, path),
  orderToStartDate: day,
  vatPermille: permille,
  retentionPermille: permille,
  performanceBondPermille: permille,
  penaltyPerDayDivisor: (value, path) => whole(value, LIMITS.penaltyPerDayDivisorMin, LIMITS.penaltyPerDayDivisor, path),
  penaltyCapPermille: permille,
  warrantyMonths: (value, path) => whole(value, LIMITS.warrantyMonthsMin, LIMITS.warrantyMonths, path),
  priceRevision: (value, path) => (typeof value === 'boolean' ? value : refuse(path)),
};

/**
 * Checks what a reading of a tender file proposes, before it is kept: built
 * anew from the fields it knows — never the answer as it came.
 *
 * - Every text cleaned as an imported cell and bounded as the sheet's or the
 *   schedule's own; chapters and lines no more than the Excel import reads.
 * - Every number whole and within the sheet's bounds; a quantity to the
 *   thousandth.
 * - Every source names a file of the draft, and where in it by its unit
 *   (`daoSourceUnit`): a page or a part it has, or none for the Excel. A page
 *   outside, or one given to the Excel, refuses the whole answer, as anything
 *   else wrong does.
 * - A line's chapter is one of `sections`; a chapter is listed once.
 *
 * `files`: the draft's, with their pages as counted. The amounts come back
 * whole, null when not read: what `budget:read` hides is taken out when the
 * draft is read, not here.
 */
export function daoProposalOf(answer: unknown, files: readonly IDaoProposalFile[]): DaoProposalCheck {
  const named = new Map(files.map((file) => [file.id, file]));

  const source = (value: unknown, path: string): IDaoSource | null => {
    if (value === null || value === undefined) {
      return null;
    }
    const raw = record(value, path);
    const file = typeof raw.fileId === 'string' ? named.get(raw.fileId) : undefined;
    if (!file || (daoSourceUnit(file.kind) !== 'none' && file.pages === null)) {
      return refuse(`${path}.fileId`);
    }
    if (daoSourceUnit(file.kind) === 'none') {
      return raw.page === null || raw.page === undefined ? { fileId: file.id, page: null } : refuse(`${path}.page`);
    }
    return { fileId: file.id, page: whole(raw.page, 1, Math.min(file.pages as number, LIMITS.sourcePage), `${path}.page`) };
  };

  /** `{ value, source }`, or null when nothing was read. */
  const proposed = <T>(value: unknown, path: string, read: (inner: unknown, path: string) => T): IDaoProposedValue<T> | null => {
    if (value === null || value === undefined) {
      return null;
    }
    const raw = record(value, path);
    if (raw.value === null || raw.value === undefined) {
      return null;
    }
    return { value: read(raw.value, `${path}.value`), source: source(raw.source, `${path}.source`) };
  };

  const amount = (max: number) => (value: unknown, path: string) => whole(value, LIMITS.amountExclTaxMin, max, path);

  try {
    const raw = record(answer, 'answer');

    const lots = list(raw.lots ?? [], DAO_IMPORT_LIMITS.lots, 'lots').map((lot, index) => text(lot, LIMITS.lot, `lots.${index}`));

    const facts: DaoProposalFacts = {};
    const rawFacts = record(raw.facts ?? {}, 'facts');
    for (const field of Object.keys(FACTS) as WorksiteContractFactField[]) {
      const read = proposed(rawFacts[field], `facts.${field}`, FACTS[field] as (value: unknown, path: string) => unknown);
      if (read) {
        (facts as Record<string, unknown>)[field] = read;
      }
    }

    const sections: IDaoProposedSection[] = [];
    const numbers = new Set<string>();
    list(raw.sections ?? [], CONTRACT_IMPORT_LIMITS.sections, 'sections').forEach((value, index) => {
      const path = `sections.${index}`;
      const section = record(value, path);
      const number = normalizeItemNumber(text(section.number, CONTRACT_ITEM_NUMBER_MAX, `${path}.number`));
      if (numbers.has(number)) {
        refuse(`${path}.number`);
      }
      numbers.add(number);
      sections.push({ number, label: text(section.label, CONTRACT_ITEM_LABEL_MAX, `${path}.label`), source: source(section.source, `${path}.source`) });
    });

    const items: IDaoProposedItem[] = list(raw.items ?? [], CONTRACT_IMPORT_LIMITS.rows, 'items').map((value, index) => {
      const path = `items.${index}`;
      const item = record(value, path);
      const section = item.section === null || item.section === undefined ? null : normalizeItemNumber(text(item.section, CONTRACT_ITEM_NUMBER_MAX, `${path}.section`));
      if (section !== null && !numbers.has(section)) {
        refuse(`${path}.section`);
      }
      const quantity = item.contractQuantity;
      if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0 || quantity > CONTRACT_QUANTITY_MAX || decimalsOf(quantity) > QUANTITY_DECIMALS) {
        refuse(`${path}.contractQuantity`);
      }
      return {
        section,
        number: normalizeItemNumber(text(item.number, CONTRACT_ITEM_NUMBER_MAX, `${path}.number`)),
        label: text(item.label, CONTRACT_ITEM_LABEL_MAX, `${path}.label`),
        unit: text(item.unit, CONTRACT_ITEM_UNIT_MAX, `${path}.unit`),
        contractQuantity: quantity,
        unitPrice: item.unitPrice === null || item.unitPrice === undefined ? null : whole(item.unitPrice, 0, CONTRACT_UNIT_PRICE_MAX, `${path}.unitPrice`),
        source: source(item.source, `${path}.source`),
      };
    });

    const rawTotals = record(raw.printedTotals ?? {}, 'printedTotals');
    const printedTotals = Object.fromEntries(
      (['exclTax', 'vat', 'inclTax'] as const).map((kind) => [kind, proposed(rawTotals[kind], `printedTotals.${kind}`, amount(TOTAL_MAX))]),
    ) as { [K in keyof IContractTotals]: IDaoProposedValue<number> | null };

    return {
      proposal: {
        lots,
        facts,
        amountExclTax: proposed(raw.amountExclTax, 'amountExclTax', amount(LIMITS.amountExclTax)),
        sections,
        items,
        printedTotals,
      },
    };
  } catch (error) {
    if (error instanceof Refused) {
      return { refused: error.path };
    }
    throw error;
  }
}

/**
 * The line numbers proposed more than once, as `normalizeItemNumber` writes
 * them: each once, with the indexes of its lines in `items`, in order. Not a
 * refusal of the reading — a real tender may hold one — but an alert on
 * screen 2, and a refusal when the draft is validated: one rule for both.
 */
export function duplicateItemNumbers(items: readonly Pick<IDaoProposedItem, 'number'>[]): Map<string, number[]> {
  const seen = new Map<string, number[]>();
  items.forEach(({ number }, index) => {
    const key = normalizeItemNumber(number);
    seen.set(key, [...(seen.get(key) ?? []), index]);
  });
  return new Map([...seen].filter(([, indexes]) => indexes.length > 1));
}

/**
 * What a proposal shows without `budget:read` on every worksite: these
 * fields, and none other — a field added later is hidden until listed here.
 * The market sheet's facts are rates, days and dates, never an amount: a
 * fact added later is sorted here too, or nothing compiles.
 */
export const DAO_PROPOSAL_SHOWN_WITHOUT_BUDGET = {
  proposal: ['lots', 'facts', 'sections', 'items'],
  facts: [
    'label',
    'tenderNumber',
    'lot',
    'durationDays',
    'orderToStartDate',
    'vatPermille',
    'retentionPermille',
    'performanceBondPermille',
    'penaltyPerDayDivisor',
    'penaltyCapPermille',
    'warrantyMonths',
    'priceRevision',
  ],
  section: ['number', 'label', 'source'],
  item: ['section', 'number', 'label', 'unit', 'contractQuantity', 'source'],
} as const satisfies { proposal: readonly (keyof IDaoProposal)[]; facts: readonly (keyof DaoProposalFacts)[]; section: readonly (keyof IDaoProposedSection)[]; item: readonly (keyof IDaoProposedItem)[] };

/** The amounts it hides. With the list above, every field: one neither shown nor hidden does not compile. */
type Hidden = { proposal: 'amountExclTax' | 'printedTotals'; facts: never; section: never; item: 'unitPrice' };
type Shown = typeof DAO_PROPOSAL_SHOWN_WITHOUT_BUDGET;
type Sorted<T, K extends keyof Shown> = Exclude<keyof T, Shown[K][number] | Hidden[K]> extends never ? true : false;
const EVERY_FIELD_SORTED: [Sorted<IDaoProposal, 'proposal'>, Sorted<DaoProposalFacts, 'facts'>, Sorted<IDaoProposedSection, 'section'>, Sorted<IDaoProposedItem, 'item'>] = [
  true,
  true,
  true,
  true,
];
void EVERY_FIELD_SORTED;

function only<T extends object, K extends keyof T>(from: T, keys: readonly K[]): Pick<T, K> {
  return Object.fromEntries(keys.filter((key) => key in from).map((key) => [key, from[key]])) as Pick<T, K>;
}

/** A proposal as shown without `budget:read` on every worksite: its amounts absent, never a zero. */
export function daoProposalWithoutAmounts(proposal: IDaoProposal): IDaoProposal {
  const shown = DAO_PROPOSAL_SHOWN_WITHOUT_BUDGET;
  return {
    ...only(proposal, shown.proposal),
    facts: only(proposal.facts, shown.facts),
    sections: proposal.sections.map((section) => only(section, shown.section)),
    items: proposal.items.map((item) => only(item, shown.item)),
  };
}

/** What screen 2 shows to look at before validating: only `duplicateNumber` blocks it, and the API checks it again. */
export const DAO_PROPOSAL_WARNINGS = {
  /** Blocks the validation. `items`: the positions of the lines with one number. */
  duplicateNumber: 'daoImport.warnings.duplicateNumber',
  /** `withPrices` only. `field`: `exclTax`, `vat` or `inclTax`; `params: { printed, computed }`, in millimes. */
  totalMismatch: 'daoImport.warnings.totalMismatch',
  /** `withPrices` only. The total before tax worked out is not the amount read; `params: { printed, computed }`. */
  amountMismatch: 'daoImport.warnings.amountMismatch',
  /** `items`: the lines at quantity 0. */
  zeroQuantity: 'daoImport.warnings.zeroQuantity',
  /** `withPrices` only. `items`: the lines without a price. */
  missingPrice: 'daoImport.warnings.missingPrice',
  /** Read without saying where: `field` for a fact (`facts.<name>`), or `items` for lines. */
  noSource: 'daoImport.warnings.noSource',
} as const;
export type DaoProposalWarningCode = (typeof DAO_PROPOSAL_WARNINGS)[keyof typeof DAO_PROPOSAL_WARNINGS];

export interface IDaoProposalWarning {
  code: DaoProposalWarningCode;
  /** Positions in `items`, from 0, in order. */
  items?: number[];
  field?: string;
  params?: Record<string, number>;
}

const positions = (items: readonly IDaoProposedItem[], test: (item: IDaoProposedItem) => boolean): number[] =>
  items.flatMap((item, index) => (test(item) ? [index] : []));

/**
 * What to look at before validating a proposal, one rule for screen 2 and the
 * API. Without `withPrices` — `budget:read` on every worksite — nothing that
 * touches an amount, even when the proposal holds one: a gap told is a gap in
 * money. Totals are compared exactly, in millimes.
 */
export function daoProposalWarnings(proposal: IDaoProposal, { withPrices }: { withPrices: boolean }): IDaoProposalWarning[] {
  const { items } = proposal;
  const warnings: IDaoProposalWarning[] = [...duplicateItemNumbers(items).values()].map((indexes) => ({ code: DAO_PROPOSAL_WARNINGS.duplicateNumber, items: indexes }));
  const some = (code: DaoProposalWarningCode, at: number[]) => (at.length > 0 ? [{ code, items: at }] : []);
  warnings.push(...some(DAO_PROPOSAL_WARNINGS.zeroQuantity, positions(items, (item) => item.contractQuantity === 0)));
  if (withPrices) {
    warnings.push(...some(DAO_PROPOSAL_WARNINGS.missingPrice, positions(items, (item) => item.unitPrice === undefined || item.unitPrice === null)));
    const computed = contractTotals(items, proposal.facts.vatPermille?.value ?? null);
    for (const field of ['exclTax', 'vat', 'inclTax'] as const) {
      const printed = proposal.printedTotals?.[field]?.value;
      const worked = computed[field];
      if (printed !== undefined && worked !== null && printed !== worked) {
        warnings.push({ code: DAO_PROPOSAL_WARNINGS.totalMismatch, field, params: { printed, computed: worked } });
      }
    }
    const amount = proposal.amountExclTax?.value;
    if (amount !== undefined && computed.exclTax !== null && amount !== computed.exclTax) {
      warnings.push({ code: DAO_PROPOSAL_WARNINGS.amountMismatch, params: { printed: amount, computed: computed.exclTax } });
    }
  }
  for (const [name, fact] of Object.entries(proposal.facts)) {
    if (fact && fact.source === null) {
      warnings.push({ code: DAO_PROPOSAL_WARNINGS.noSource, field: `facts.${name}` });
    }
  }
  warnings.push(...some(DAO_PROPOSAL_WARNINGS.noSource, positions(items, (item) => item.source === null)));
  return warnings;
}
