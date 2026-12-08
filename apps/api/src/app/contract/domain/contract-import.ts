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
  CONTRACT_IMPORT_WARNINGS,
  contractTotals,
  isKnownUnit,
  type ContractImportColumn,
  type IContractTotals,
  type IContractImportWarning,
  type IContractImportLine,
  type IContractImportOptions,
  type IContractImportPreview,
  type IContractImportProblem,
  type IContractImportQuantityColumn,
  type IContractImportSection,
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
  choice: { quantityColumn?: number; chapterLabels?: ReadonlyMap<string, string>; includeZeroRows?: boolean } = {},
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
  let sectionColumn: number | undefined;
  // « Montant », « Prix total »: where a printed total stands; else the row's rightmost number.
  let amountColumn: number | undefined;
  rows[headerIndex]!.cells.forEach((cell, index) => {
    if (cell && isQuantityHeader(cell.text)) {
      quantityColumns.push({ index, header: cell.text.trim() });
      return;
    }
    const column = cell ? importColumnOf(cell.text) : null;
    if (column && !columns.has(column)) {
      columns.set(column, index);
    } else if (cell && sectionColumn === undefined && CHAPTER_HEADERS.has(plainHeader(cell.text))) {
      sectionColumn = index;
    } else if (cell && amountColumn === undefined && AMOUNT_HEADERS.test(plainHeader(cell.text))) {
      amountColumn = index;
    }
  });
  // The rightmost proposed: a tender's file puts the quantity of the lot last.
  const quantityColumn = choice.quantityColumn ?? quantityColumns.at(-1)!.index;
  if (!quantityColumns.some(({ index }) => index === quantityColumn)) {
    throw new ContractImportOptionException('columnUnknown');
  }
  columns.set('contractQuantity', quantityColumn);
  const sections = new SectionsSeen(choice.chapterLabels ?? new Map());

  const lines: IContractImportLine[] = [];
  const problems: IContractImportProblem[] = [];
  const warnings: IContractImportWarning[] = [];
  // Lines at 0 left out, as a tender's file lists what another lot buys.
  let zeroQuantityRows = 0;
  // The last of each: a schedule prints its grand totals at the bottom.
  const printed: Partial<Record<keyof IContractTotals, { value: number; row: number }>> = {};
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
    // « Total HT », « TVA », « TTC », a subtotal: never a heading nor a line; the grand totals read, with prices only.
    const total = totalOf(row, cellOf, amountColumn);
    if (total) {
      if (total.said) {
        warnings.push({ row: row.row, code: CONTRACT_IMPORT_WARNINGS.totalRowSkipped });
      }
      if (withPrices && total.kind !== null) {
        const value = printedAmountOf(row, amountColumn);
        if (value !== null) {
          printed[total.kind] = { value, row: row.row };
        }
      }
      continue;
    }
    const heading = headingOf(row, cellOf);
    if (heading) {
      sections.heading(heading);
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

    // Left out before its number is checked: a line not imported takes no number.
    if (problems.length === before && contractQuantity === 0 && !choice.includeZeroRows) {
      zeroQuantityRows += 1;
      continue;
    }
    if (number) {
      if (seen.has(number)) {
        problem('number', 'contractImport.errors.duplicateNumber');
      } else if (existingNumbers.has(number)) {
        problem('number', 'contractImport.errors.numberTaken');
      }
      seen.add(number);
    }
    if (problems.length === before && contractQuantity !== null) {
      const written = sectionColumn === undefined ? undefined : row.cells[sectionColumn];
      // A « Chapitre » cell in error names no chapter: the line stands under the heading above, and it is said.
      const sectionKey = sections.line(written && written.kind !== 'error' ? cleanImportedText(written.text).text : '');
      lines.push({
        row: row.row,
        number,
        label,
        unit,
        contractQuantity,
        ...(unitPrice === undefined ? {} : { unitPrice }),
        sectionKey,
        ...(contractQuantity === 0 ? { zeroQuantity: true } : {}),
      });
      if (!isKnownUnit(unit)) {
        warnings.push({ row: row.row, code: CONTRACT_IMPORT_WARNINGS.unknownUnit });
      }
      // A column the import does not take from — a total, a note, the chapter's — in error: the file may be broken there.
      const read = new Set(columns.values());
      if (row.cells.some((cell, index) => cell?.kind === 'error' && !read.has(index))) {
        warnings.push({ row: row.row, code: CONTRACT_IMPORT_WARNINGS.errorCellOutside });
      }
    }
  }

  if (lines.length === 0 && problems.length === 0) {
    throw new ContractImportFileException('empty');
  }
  // Read from its preview: a sheet of headings is not a schedule, and each chapter is written once.
  if (sections.list().length > CONTRACT_IMPORT_LIMITS.sections) {
    throw new ContractImportFileException('tooManySections');
  }
  return {
    lines,
    problems,
    pricesIgnored: hasPrices && !withPrices,
    cleanedCells,
    quantityColumns,
    quantityColumn,
    sections: sections.list(),
    zeroQuantityRows,
    warnings,
    // Read under budget:read only, and absent without: no amount of the file goes out otherwise.
    ...(withPrices
      ? {
          printed,
          ...(hasPrices ? { totals: contractTotals(lines, null) } : {}),
        }
      : {}),
  };
}

/** What one sheet would import: the preview, but the workbook's sheets — and the printed totals' rows. */
export type SheetPlan = Omit<IContractImportPreview, 'sheets' | 'sheet' | 'printedTotals'> & {
  printed?: Partial<Record<keyof IContractTotals, { value: number; row: number }>>;
};

/** A printed total's kind, from the words of its row; null for a subtotal, skipped but not read. */
type TotalKind = keyof IContractTotals | null;

/** « Montant », « Montant HT », « Prix total », « Total », « المبلغ »: the column a printed total stands in. */
const AMOUNT_HEADERS = /^(montants?( ht| total)?|prix total( ht)?|total( ht)?|(ال)?مبلغ.*)$/;

/**
 * A row printing a total: nothing in the unit nor the quantity, and either its
 * words start with a total's (« Total », « Montant », « TVA », « TTC », the
 * Arabic ones), or it has a number in the amount column — « Travaux soumis à
 * TVA » alone is a chapter's title, not a total. Then:
 *   - a grand total is read: TTC, VAT, or the amount excluding tax (« Total »
 *     alone, « Total HT », « Total HTVA », « Total général », « Montant HT »)
 *     — `kind`;
 *   - a chapter's subtotal (« Sous-total », « Total du chapitre », « Total A »)
 *     is skipped, nothing said;
 *   - any other row starting « Total » is skipped too, but said (`said`):
 *     it may be an item without its unit nor its quantity.
 */
function totalOf(
  row: ImportRow,
  cellOf: (column: ContractImportColumn) => ImportCell | undefined,
  amountColumn: number | undefined,
): { kind: TotalKind; said: boolean } | null {
  const filled = (column: ContractImportColumn) => Boolean(cellOf(column)?.text.trim());
  if (filled('unit') || filled('contractQuantity')) {
    return null;
  }
  // The label's words; the number column's when the label is empty — « Total HT » written there.
  const words = plainHeader(cellOf('label')?.text ?? '') || plainHeader(cellOf('number')?.text ?? '');
  const starts = /^(total|montant|tva|t v a|ttc|t t c|المجموع|الجملة|جملة|الأداء|الاداء)( |$)/.test(words);
  const amount = amountColumn === undefined ? undefined : row.cells[amountColumn];
  const priced = Boolean(amount && amount.kind !== 'error' && amount.text.trim() !== '' && (amount.kind === 'number' || parseTypedNumber(amount.text) !== null));
  if (!words || (!starts && !priced)) {
    return null;
  }
  if (/^(sous total|s total|total (du |de la |des )?(chapitre|chap|partiel|lot)|المجموع الجزئي)( |$)/.test(words)) {
    return { kind: null, said: false };
  }
  if (/(^| )(ttc|t t c|toutes taxes( comprises)?)( |$)|باعتبار الأداء|باعتبار الاداء/.test(words) && !/دون اعتبار/.test(words)) {
    return { kind: 'inclTax', said: false };
  }
  if (/(^| )(tva|t v a)( |$)|الأداء على القيمة المضافة|الاداء على القيمة المضافة/.test(words) && !/(^| )(ht|h t|hors tva)( |$)/.test(words)) {
    return { kind: 'vat', said: false };
  }
  // « Total » or « المجموع » alone is the commonest foot of a schedule: before « TVA » and « TTC », the amount excluding tax.
  if (
    /^(total|المجموع|الجملة|جملة)$/.test(words) ||
    /^(total (general )?(ht|h t|htva|hors taxes?|hors tva)|total general|montant (total )?(ht|h t|htva|hors taxes?)|montant total|المجموع دون اعتبار|المجموع العام)( |$)/.test(words)
  ) {
    return { kind: 'exclTax', said: false };
  }
  // « Total A », « Total 3.2 », « Total II »: a chapter's, by its number.
  if (/^total ([a-z]{1,3}|[ivxlc]{1,6}|\d{1,3}( \d{1,3})*)$/.test(words)) {
    return { kind: null, said: false };
  }
  // Any other « Total … »: skipped, and said. Anything else is read as before — a title, or an item.
  return /^(total|المجموع|الجملة|جملة)( |$)/.test(words) ? { kind: null, said: true } : null;
}

/** A printed total, in millimes: in the amount column, else the row's rightmost number; null when none reads. */
function printedAmountOf(row: ImportRow, amountColumn: number | undefined): number | null {
  const cells = amountColumn === undefined ? [...row.cells].reverse() : [row.cells[amountColumn]];
  for (const cell of cells) {
    if (!cell || cell.kind === 'error' || cell.formulaWithoutValue || cell.text.trim() === '') {
      continue;
    }
    const value = cell.kind === 'number' ? Number(cell.text) : parseTypedNumber(cell.text);
    if (value !== null && Number.isFinite(value) && value >= 0 && value * MINOR_PER_UNIT <= Number.MAX_SAFE_INTEGER) {
      return Math.round(value * MINOR_PER_UNIT);
    }
    if (amountColumn !== undefined) {
      return null;
    }
  }
  return null;
}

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

/** A column naming each line's chapter. */
const CHAPTER_HEADERS = new Set(['chapitre', 'chap', 'section', 'الباب', 'باب']);

/** A chapter's number, as long as the table keeps one. */
const SECTION_NUMBER_MAX = 30;
/** As `contract_sections` holds it (`ck_contract_sections_label`), in characters. */
export const SECTION_LABEL_MAX = 500;

/** A chapter's label as it is kept: past `SECTION_LABEL_MAX`, cut and ended « … » — never a file refused for a long title. */
export function sectionLabelOf(label: string): string {
  const chars = [...label.trim()];
  return chars.length <= SECTION_LABEL_MAX ? chars.join('') : `${chars.slice(0, SECTION_LABEL_MAX - 1).join('').trimEnd()}…`;
}

/** A heading's label with its number ahead: « A – Chaussées », « II. Trottoirs », « 3) Divers ». */
const NUMBERED_HEADING = /^([A-Z]{1,3}|[IVXLC]{1,6}|\d{1,3}(?:\.\d{1,3})*)\s*[-–—.:)]\s*(\S.*)$/u;

interface Heading {
  key: string;
  number: string | null;
  label: string;
  row: number;
}

/**
 * A row that names a chapter: text in the number or label column, nothing
 * in the unit nor in the quantity — a line short of both is a heading, one
 * short of either is an item with a problem.
 */
function headingOf(row: ImportRow, cellOf: (column: ContractImportColumn) => ImportCell | undefined): Heading | null {
  const filled = (column: ContractImportColumn) => {
    const cell = cellOf(column);
    return Boolean(cell && (cell.text.trim() !== '' || cell.formulaWithoutValue));
  };
  if (filled('unit') || filled('contractQuantity') || filled('unitPrice')) {
    return null;
  }
  // A cell in error (« #REF! ») names nothing: the row is read as a line, and its problem said.
  if (cellOf('number')?.kind === 'error' || cellOf('label')?.kind === 'error') {
    return null;
  }
  const text = (column: ContractImportColumn) => cleanImportedText(cellOf(column)?.text ?? '').text;
  let number: string | null = normalizeItemNumber(text('number')) || null;
  let label = text('label');
  if (!number) {
    const numbered = NUMBERED_HEADING.exec(label);
    if (numbered) {
      [number, label] = [numbered[1]!, numbered[2]!.trim()];
    }
  }
  if (number && number.length > SECTION_NUMBER_MAX) {
    [number, label] = [null, `${number} ${label}`.trim()];
  }
  if (!number && !label) {
    return null;
  }
  return { key: number ?? `row:${row.row}`, number, label: label || number!, row: row.row };
}

/**
 * The chapters as the lines meet them: a heading stands until the next one; a
 * « Chapitre » cell names the line's own, and is one with a heading of the
 * same number. Only those a line stands under are kept, in that order.
 */
class SectionsSeen {
  private current: Heading | null = null;
  private readonly headings = new Map<string, Heading>();
  private readonly used = new Map<string, IContractImportSection>();

  constructor(private readonly labels: ReadonlyMap<string, string>) {}

  heading(heading: Heading): void {
    this.current = heading;
    if (!this.headings.has(heading.key)) {
      this.headings.set(heading.key, heading);
    }
  }

  /** The key of the line's chapter: its « Chapitre » cell's, else the heading it stands under's. */
  line(written: string): string | null {
    const key = written ? normalizeItemNumber(written) : (this.current?.key ?? null);
    if (key !== null && !this.used.has(key)) {
      const heading = this.headings.get(key) ?? (written ? undefined : this.current!);
      const number = heading ? heading.number : key.length <= SECTION_NUMBER_MAX ? key : null;
      // Whichever names it — a heading, the « Chapitres » sheet, a « Chapitre » cell — cut where the table stops.
      const label = sectionLabelOf((number !== null ? this.labels.get(number) : undefined) ?? heading?.label ?? key);
      this.used.set(key, { key, number, label, row: heading?.row ?? null });
    }
    return key;
  }

  list(): IContractImportSection[] {
    return [...this.used.values()];
  }
}

/** A sheet named « Chapitres »: its numbers' labels name the chapters. */
const CHAPTERS_SHEETS = new Set(['chapitres', 'chapitre', 'الابواب', 'ابواب']);
const CHAPTER_LABEL_HEADERS = new Set(['intitule', 'intitules', 'titre', 'libelle', 'designation', 'العنوان', 'البيان']);
const CHAPTER_NUMBER_HEADERS = new Set(['numero', 'n', 'no', 'num', 'chapitre', 'code', 'رقم', 'الرقم']);

export const isChaptersSheet = (name: string): boolean => CHAPTERS_SHEETS.has(plainHeader(name));

/** Number → label, from a « Chapitres » sheet: under the first row naming both columns. */
export function chapterLabelsOf(rows: readonly ImportRow[]): Map<string, string> {
  const labels = new Map<string, string>();
  const headerIndex = rows.slice(0, HEADER_SEARCH_ROWS).findIndex((row) => columnsOf(row) !== null);
  if (headerIndex < 0) {
    return labels;
  }
  const { number, label } = columnsOf(rows[headerIndex]!)!;
  for (const row of rows.slice(headerIndex + 1)) {
    const key = normalizeItemNumber(cleanImportedText(row.cells[number]?.text ?? '').text);
    const text = cleanImportedText(row.cells[label]?.text ?? '').text;
    if (key && text && !labels.has(key)) {
      labels.set(key, text);
    }
  }
  return labels;
}

function columnsOf(row: ImportRow): { number: number; label: number } | null {
  const plain = row.cells.map((cell) => (cell ? plainHeader(cell.text) : ''));
  const number = plain.findIndex((header) => CHAPTER_NUMBER_HEADERS.has(header));
  const label = plain.findIndex((header) => CHAPTER_LABEL_HEADERS.has(header));
  return number >= 0 && label >= 0 ? { number, label } : null;
}

/** The sheets to read: those counted to propose one, the one asked for, and « Chapitres ». */
export const sheetsWanted =
  (options: IContractImportOptions) =>
  ({ index, name }: { index: number; name: string }): boolean =>
    index < CONTRACT_IMPORT_LIMITS.countedSheets || index === options.sheet || isChaptersSheet(name);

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
 * quantity column asked for, else the rightmost; the chapters' labels from a
 * « Chapitres » sheet, when there is one.
 */
export function planWorkbookImport(
  sheets: readonly ImportSheet[],
  options: IContractImportOptions,
  existingNumbers: ReadonlySet<string>,
  withPrices: boolean,
  /** The worksite's chapters, number → label: one of the file under another label is said. */
  existingSections: ReadonlyMap<string, string> = new Map(),
  /** The market sheet's VAT rate and amount, read under budget:read only: the totals are checked against them. */
  market: { vatPermille: number | null; amountExclTax: number | null } | null = null,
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
  const chapters = sheets.find(({ index, name, rows }) => index !== sheet && rows && isChaptersSheet(name));
  const plan = planContractImport(chosen.rows, existingNumbers, withPrices, {
    quantityColumn: options.quantityColumn,
    chapterLabels: chapters ? chapterLabelsOf(chapters.rows!) : undefined,
    includeZeroRows: options.includeZeroRows,
  });
  // The worksite's label is kept (`placeSections` finds a chapter by its number): the file's is said to differ.
  const renamed = (plan.sections ?? []).flatMap((section): IContractImportWarning[] => {
    const kept = section.number === null ? undefined : existingSections.get(section.number);
    return kept !== undefined && plainHeader(kept) !== plainHeader(section.label)
      ? [{ row: section.row, code: CONTRACT_IMPORT_WARNINGS.sectionLabelDiffers, params: { label: kept } }]
      : [];
  });
  const { printed, totals: unrated, ...rest } = plan;
  // The VAT from the market sheet's rate: none without it.
  const totals = unrated === undefined || !withPrices ? undefined : contractTotals(plan.lines, market?.vatPermille ?? null);
  const mismatches: IContractImportWarning[] = [];
  if (withPrices && totals) {
    for (const kind of ['exclTax', 'vat', 'inclTax'] as const) {
      const shown = printed?.[kind];
      if (shown && totals[kind] !== null && shown.value !== totals[kind]) {
        mismatches.push({ row: shown.row, code: CONTRACT_IMPORT_WARNINGS.totalMismatch, params: { total: kind, printed: shown.value, computed: totals[kind]! } });
      }
    }
    // The amount typed on the market sheet: the whole file against it.
    const typed = market?.amountExclTax ?? null;
    if (typed !== null && totals.exclTax !== null && typed !== totals.exclTax) {
      mismatches.push({ row: null, code: CONTRACT_IMPORT_WARNINGS.totalMismatch, params: { total: 'exclTax', printed: typed, computed: totals.exclTax, source: 'sheet' } });
    }
  }
  const printedTotals = withPrices
    ? printed && Object.keys(printed).length > 0
      ? { exclTax: printed.exclTax?.value ?? null, vat: printed.vat?.value ?? null, inclTax: printed.inclTax?.value ?? null }
      : null
    : undefined;
  const warnings = [...mismatches, ...renamed, ...(plan.warnings ?? [])].sort((a, b) => (a.row ?? 0) - (b.row ?? 0));
  return {
    ...rest,
    ...(printedTotals === undefined ? {} : { printedTotals }),
    ...(totals === undefined ? {} : { totals }),
    warnings: warnings.slice(0, CONTRACT_IMPORT_LIMITS.warnings),
    ...(warnings.length > CONTRACT_IMPORT_LIMITS.warnings ? { warningsTruncated: warnings.length - CONTRACT_IMPORT_LIMITS.warnings } : {}),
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
