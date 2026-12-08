/**
 * Reading a schedule from a spreadsheet: which column is which, and what a
 * number typed by a person means. Pure, so that the API reads a file and the
 * screen explains it the same way.
 */

/** What an imported file may hold, at most — past any of them, the whole file is refused. */
export const CONTRACT_IMPORT_LIMITS = {
  /** The file as sent, compressed. */
  fileBytes: 2 * 1024 * 1024,
  /** Rows read from a sheet, the header included. */
  rows: 2_000,
  /** Sheets a workbook may hold: an annex or two never refuses a tender's file; past this, `tooManySheets`. */
  sheets: 50,
  /** Sheets whose item rows are counted to propose one: the others are listed, `itemRows: null`, still chosen. */
  countedSheets: 10,
  /** Columns read: A to T. */
  columns: 20,
  /** Characters in one cell. */
  cellChars: 500,
  /** Chapters one import names (docs/28): past this, `tooManySections` — the file is refused from its preview. */
  sections: 200,
  /** Warnings listed in a preview (docs/28, B2); the rest counted in `warningsTruncated`. */
  warnings: 200,
} as const;

export type ContractImportColumn = 'number' | 'label' | 'unit' | 'contractQuantity' | 'unitPrice';

/** Without these, the sheet is not a schedule. The price may be missing: it is entered later. */
export const REQUIRED_IMPORT_COLUMNS: readonly ContractImportColumn[] = ['number', 'label', 'unit', 'contractQuantity'];

/** The headers each column is known by, in French and in Arabic — compared once simplified. */
const HEADERS: Record<ContractImportColumn, readonly string[]> = {
  number: ['n', 'no', 'num', 'numero', 'n article', 'numero article', 'article', 'n prix', 'رقم', 'الرقم', 'رقم الفصل', 'ر ت'],
  label: ['designation', 'libelle', 'description', 'designation des ouvrages', 'nature des travaux', 'البيان', 'التسمية', 'الوصف', 'بيان الأشغال'],
  unit: ['u', 'unite', 'الوحدة', 'وحدة'],
  contractQuantity: ['quantite', 'qte', 'qt', 'quantite marche', 'qte marche', 'الكمية', 'كمية'],
  unitPrice: ['pu', 'p u', 'p u ht', 'prix unitaire', 'prix u', 'prix', 'pu ht', 'prix unitaire ht', 'سعر الوحدة', 'السعر', 'الثمن الفردي', 'الثمن'],
};

/** Lower case, no accents nor Arabic vowel marks, punctuation as spaces, spaces single. */
function simplify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[°º.:;,'’"()[\]/\\_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const BY_HEADER = new Map<string, ContractImportColumn>(
  (Object.entries(HEADERS) as [ContractImportColumn, readonly string[]][]).flatMap(([column, names]) =>
    names.map((name) => [simplify(name), column] as const),
  ),
);

/** The column a header names, or null when it names none of them. */
export function importColumnOf(header: string): ContractImportColumn | null {
  return BY_HEADER.get(simplify(header)) ?? null;
}

/** Eastern Arabic (٠-٩) and Persian (۰-۹) digits, read as 0-9. */
function westernDigits(text: string): string {
  return text
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0));
}

/**
 * A number as a person typed it: « 1 234,5 », « 1234.5 », « 1,234.5 », in
 * Arabic digits too, with ordinary or non-breaking spaces between thousands.
 * With both a comma and a point, the last one is the decimal separator; with
 * only one of them, it is decimal unless it appears more than once. Null when
 * it is not a number at all.
 */
export function parseTypedNumber(text: string): number | null {
  let value = westernDigits(text)
    .replace(/٫/g, '.') // Arabic decimal separator
    .replace(/٬/g, ',') // Arabic thousands separator
    .replace(/[\s\u00a0\u2007\u2009\u202f]/g, '');
  if (value === '') {
    return null;
  }
  const comma = value.lastIndexOf(',');
  const point = value.lastIndexOf('.');
  if (comma >= 0 && point >= 0) {
    const decimal = comma > point ? ',' : '.';
    const thousands = decimal === ',' ? '.' : ',';
    value = value.split(thousands).join('').replace(decimal, '.');
  } else if (comma >= 0) {
    value = value.indexOf(',') === comma ? value.replace(',', '.') : value.split(',').join('');
  } else if (point >= 0 && value.indexOf('.') !== point) {
    value = value.split('.').join('');
  }
  if (!/^-?\d+(\.\d+)?$/.test(value)) {
    return null;
  }
  return Number(value);
}

/** How many decimals a typed number carries, once read — to refuse a millime split in two. */
export function decimalsOf(value: number): number {
  const written = String(value);
  if (written.includes('e')) {
    return Number.POSITIVE_INFINITY;
  }
  return written.split('.')[1]?.length ?? 0;
}
