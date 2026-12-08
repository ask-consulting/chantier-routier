import {
  CONTRACT_ITEM_LABEL_MAX,
  CONTRACT_ITEM_NUMBER_MAX,
  CONTRACT_ITEM_UNIT_MAX,
  CONTRACT_QUANTITY_MAX,
  CONTRACT_UNIT_PRICE_MAX,
  decimalsOf,
  importColumnOf,
  normalizeItemNumber,
  parseTypedNumber,
  QUANTITY_DECIMALS,
  CONTRACT_IMPORT_LIMITS,
  type ContractImportColumn,
  type IContractImportLine,
  type IContractImportOptions,
  type IContractImportPreview,
  type IContractImportProblem,
  type IContractImportQuantityColumn,
} from '@chantia/shared';
import { cleanImportedText } from '../../shared/validation/clean-imported-text';
import { ContractImportFileException, ContractImportOptionException } from './contract-import.exceptions';
import type { ImportSheet } from './sheet-reader.port';

/** A cell as the reader gives it. */
export interface ImportCell {
  text: string;
  kind: 'number' | 'text' | 'bool' | 'error';
  formulaWithoutValue?: boolean;
}

export interface ImportRow {
  row: number;
  cells: (ImportCell | undefined)[];
}

/** The header is looked for among the first rows: a title or two often sits above it. */
const HEADER_SEARCH_ROWS = 15;

/** Millimes in a dinar: a price in the file is in dinars. */
const MINOR_PER_UNIT = 1000;

/**
 * From the rows of the sheet to the items they would make, every problem said
 * on its row — the same rules as an item typed by hand, nothing written.
 *
 *   - the header is the first row naming the four columns an item needs; the
 *     price is optional;
 *   - the item's number is read as text, always: « 3.10 » stays itself;
 *   - quantities and prices as typed — « 1 234,5 », Arabic digits — or as the
 *     spreadsheet stores them;
 *   - a price is read only with `withPrices`, the predicate a typed item uses;
 *     without, none is returned, not even the file's;
 *   - a number twice in the file, or already on the worksite, is refused.
 */
export function planContractImport(
  rows: readonly ImportRow[],
  existingNumbers: ReadonlySet<string>,
  withPrices: boolean,
  choice: { quantityColumn?: number } = {},
): SheetPlan {
  const headerIndex = rows.slice(0, HEADER_SEARCH_ROWS).findIndex((row) => {
    const named = new Set(row.cells.map((cell) => (cell ? importColumnOf(cell.text) : null)));
    return TEXT_COLUMNS.every((column) => named.has(column)) && row.cells.some((cell) => cell && isQuantityHeader(cell.text));
  });
  if (headerIndex < 0) {
    throw new ContractImportFileException('noHeader');
  }
  const columns = new Map<ContractImportColumn, number>();
  const quantityColumns: IContractImportQuantityColumn[] = [];
  rows[headerIndex]!.cells.forEach((cell, index) => {
    if (cell && isQuantityHeader(cell.text)) {
      quantityColumns.push({ index, header: cell.text.trim() });
      return;
    }
    const column = cell ? importColumnOf(cell.text) : null;
    if (column && !columns.has(column)) {
      columns.set(column, index);
    }
  });
  // The rightmost proposed: a tender's file puts the quantity of the lot last.
  const quantityColumn = choice.quantityColumn ?? quantityColumns.at(-1)!.index;
  if (!quantityColumns.some(({ index }) => index === quantityColumn)) {
    throw new ContractImportOptionException('columnUnknown');
  }
  columns.set('contractQuantity', quantityColumn);

  const lines: IContractImportLine[] = [];
  const problems: IContractImportProblem[] = [];
  const seen = new Set<string>();
  // Cells whose text was cleaned — line breaks, hidden marks: said in the report.
  let cleanedCells = 0;
  const hasPrices = columns.has('unitPrice');

  for (const row of rows.slice(headerIndex + 1)) {
    const cellOf = (column: ContractImportColumn) => {
      const index = columns.get(column);
      return index === undefined ? undefined : row.cells[index];
    };
    // A row with nothing in the columns read — a subtotal's blank, a note
    // in a column aside — is not a line.
    const read = [...columns.keys()].filter((column) => column !== 'unitPrice' || withPrices);
    if (read.every((column) => !cellOf(column)?.text && !cellOf(column)?.formulaWithoutValue)) {
      continue;
    }
    const problem = (field: ContractImportColumn | null, code: string) => problems.push({ row: row.row, field, code });
    const before = problems.length;

    const text = (column: ContractImportColumn, max: number): string => {
      const cell = cellOf(column);
      if (!usable(cell, column, problem)) {
        return '';
      }
      // The rule of every text shown to others, without refusing the file for
      // what a spreadsheet holds: line breaks become spaces, hidden marks go.
      const clean = cleanImportedText(cell!.text);
      if (clean.cleaned) {
        cleanedCells += 1;
      }
      const value = column === 'number' ? normalizeItemNumber(clean.text) : clean.text;
      if (value === '') {
        problem(column, 'form.errors.required');
      } else if (value.length > max) {
        problem(column, 'contractImport.errors.tooLong');
      }
      return value;
    };
    const number = text('number', CONTRACT_ITEM_NUMBER_MAX);
    const label = text('label', CONTRACT_ITEM_LABEL_MAX);
    const unit = text('unit', CONTRACT_ITEM_UNIT_MAX);
    const contractQuantity = amount(cellOf('contractQuantity'), 'contractQuantity', problem, {
      decimals: QUANTITY_DECIMALS,
      max: CONTRACT_QUANTITY_MAX,
      required: true,
    });
    const price =
      withPrices && hasPrices
        ? amount(cellOf('unitPrice'), 'unitPrice', problem, {
            decimals: 3,
            max: CONTRACT_UNIT_PRICE_MAX / MINOR_PER_UNIT,
            required: false,
          })
        : null;
    const unitPrice = price === null ? undefined : Math.round(price * MINOR_PER_UNIT);

    if (number) {
      if (seen.has(number)) {
        problem('number', 'contractImport.errors.duplicateNumber');
      } else if (existingNumbers.has(number)) {
        problem('number', 'contractImport.errors.numberTaken');
      }
      seen.add(number);
    }
    if (problems.length === before && contractQuantity !== null) {
      // No chapters yet (docs/28, B1b-2 reads them): every line stands under none.
      lines.push({ row: row.row, number, label, unit, contractQuantity, ...(unitPrice === undefined ? {} : { unitPrice }), sectionKey: null });
    }
  }

  if (lines.length === 0 && problems.length === 0) {
    throw new ContractImportFileException('empty');
  }
  return {
    lines,
    problems,
    pricesIgnored: hasPrices && !withPrices,
    cleanedCells,
    quantityColumns,
    quantityColumn,
    sections: [],
  };
}

/** What one sheet would import: the preview, but the workbook's sheets. */
export type SheetPlan = Omit<IContractImportPreview, 'sheets' | 'sheet'>;

/** The columns an item's text is read from; a quantity column is found apart, there may be several. */
const TEXT_COLUMNS: readonly ContractImportColumn[] = ['number', 'label', 'unit'];

/** Lower case, no accents nor Arabic marks, punctuation as spaces, spaces single: how headers are compared. */
export function plainHeader(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[°º.:;,'’"()[\]/\\_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** « Quantité », « Qté Maj », « Quantité lot 2 », « Lot 3 », « الكمية »: a column a quantity may be read from. */
export function isQuantityHeader(header: string): boolean {
  const plain = plainHeader(header);
  return importColumnOf(header) === 'contractQuantity' || /^(quantites?|qtes?|qt)( |$)/.test(plain) || /^lot \d+$/.test(plain) || /^(ال)?كمي/.test(plain);
}

/** The sheets to read: those counted to propose one, and the one asked for. */
export const sheetsWanted =
  (options: IContractImportOptions) =>
  ({ index }: { index: number }): boolean =>
    index < CONTRACT_IMPORT_LIMITS.countedSheets || index === options.sheet;

/** How many rows of a sheet would be items, or problems on an item: 0 when it is not a schedule at all. */
function itemRowsOf(rows: readonly ImportRow[]): number {
  try {
    const plan = planContractImport(rows, new Set(), false);
    return plan.lines.length + new Set(plan.problems.map(({ row }) => row)).size;
  } catch (error) {
    if (error instanceof ContractImportFileException) {
      return 0;
    }
    throw error;
  }
}

/**
 * The workbook's import (docs/28, step 3): the sheet asked for, else the one
 * with the most item rows — the first on a tie, or none with any; the
 * quantity column asked for, else the rightmost.
 */
export function planWorkbookImport(
  sheets: readonly ImportSheet[],
  options: IContractImportOptions,
  existingNumbers: ReadonlySet<string>,
  withPrices: boolean,
): IContractImportPreview {
  if (options.sheet !== undefined && options.sheet >= sheets.length) {
    throw new ContractImportOptionException('sheetUnknown');
  }
  const counted = sheets.map(({ index, rows }) =>
    index < CONTRACT_IMPORT_LIMITS.countedSheets && rows ? itemRowsOf(rows) : null,
  );
  const proposed = counted.reduce<number>((best, count, index) => ((count ?? 0) > (counted[best] ?? 0) ? index : best), 0);
  const sheet = options.sheet ?? proposed;
  const chosen = sheets[sheet]!;
  if (chosen.problem || !chosen.rows) {
    throw new ContractImportFileException(chosen.problem ?? 'unreadable');
  }
  const plan = planContractImport(chosen.rows, existingNumbers, withPrices, { quantityColumn: options.quantityColumn });
  return {
    ...plan,
    sheets: sheets.map(({ index, name }) => ({ index, name, itemRows: counted[index] ?? null })),
    sheet,
  };
}

/** Whether a cell may be read at all: a formula without its result, an error value, are said so. */
function usable(
  cell: ImportCell | undefined,
  column: ContractImportColumn,
  problem: (field: ContractImportColumn, code: string) => void,
): boolean {
  if (cell?.formulaWithoutValue) {
    problem(column, 'contractImport.errors.formulaWithoutValue');
    return false;
  }
  if (cell?.kind === 'error') {
    problem(column, 'contractImport.errors.cellError');
    return false;
  }
  if (!cell || cell.text.trim() === '') {
    problem(column, 'form.errors.required');
    return false;
  }
  return true;
}

/** A quantity or a price: a number, at most so many decimals, between 0 and the maximum. */
function amount(
  cell: ImportCell | undefined,
  column: ContractImportColumn,
  problem: (field: ContractImportColumn, code: string) => void,
  rule: { decimals: number; max: number; required: boolean },
): number | null {
  if (!rule.required && (!cell || (cell.text.trim() === '' && !cell.formulaWithoutValue))) {
    return null;
  }
  if (!usable(cell, column, problem)) {
    return null;
  }
  const value = cell!.kind === 'number' ? Number(cell!.text) : parseTypedNumber(cell!.text);
  if (value === null || !Number.isFinite(value)) {
    problem(column, 'contractImport.errors.notANumber');
    return null;
  }
  if (value < 0 || value > rule.max) {
    problem(column, 'contractImport.errors.outOfRange');
    return null;
  }
  // The spreadsheet's binary floating point: 0.1 + 0.2 is stored 0.30000000000000004.
  const tidy = Number(value.toFixed(rule.decimals + 3));
  if (decimalsOf(tidy) > rule.decimals) {
    problem(column, 'contractImport.errors.tooPrecise');
    return null;
  }
  return tidy;
}
