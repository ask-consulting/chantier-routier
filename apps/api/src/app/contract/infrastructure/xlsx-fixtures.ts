import { strToU8, zipSync } from 'fflate';

/**
 * Builds .xlsx files in memory for the tests — a sound one, or one trapped on
 * purpose. Only the parts the reader opens are written; a spreadsheet program
 * would want more, the reader does not.
 */

const WORKBOOK = (sheets: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
    .map((name, index) => `<sheet name="${name}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
    .join('')}</sheets></workbook>`;

const RELS = (targets: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${targets
    .map((target, index) => `<Relationship Id="rId${index + 1}" Type="worksheet" Target="${target}"/>`)
    .join('')}</Relationships>`;

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A cell as the sheet's XML writes it. */
export type FixtureCell = string | number | { formula: string; cached?: string | number } | { raw: string };

function cellXml(reference: string, value: FixtureCell): string {
  if (typeof value === 'number') {
    return `<c r="${reference}"><v>${value}</v></c>`;
  }
  if (typeof value === 'string') {
    return `<c r="${reference}" t="inlineStr"><is><t>${escape(value)}</t></is></c>`;
  }
  if ('raw' in value) {
    return value.raw;
  }
  const cached = value.cached === undefined ? '' : `<v>${value.cached}</v>`;
  const type = typeof value.cached === 'string' ? ' t="str"' : '';
  return `<c r="${reference}"${type}><f>${escape(value.formula)}</f>${cached}</c>`;
}

export const letter = (index: number): string =>
  index < 26 ? String.fromCharCode(65 + index) : letter(Math.floor(index / 26) - 1) + letter(index % 26);

/** A sheet's XML from rows of cells, row 1 first. */
export function sheetXml(rows: FixtureCell[][]): string {
  const body = rows
    .map(
      (cells, rowIndex) =>
        `<row r="${rowIndex + 1}">${cells.map((value, column) => cellXml(`${letter(column)}${rowIndex + 1}`, value)).join('')}</row>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

/** An .xlsx whose sheets are given as XML, in order; shared strings and names optional. */
export function xlsxOf(sheets: (string | Uint8Array)[], sharedStrings?: string, names?: string[]): Uint8Array {
  const parts: Record<string, Uint8Array> = {
    // As every workbook has: the DAO's reading checks it before the import's reader opens the file.
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
    ),
    'xl/workbook.xml': strToU8(WORKBOOK(sheets.map((_, index) => escape(names?.[index] ?? `Feuille${index + 1}`)))),
    'xl/_rels/workbook.xml.rels': strToU8(RELS(sheets.map((_, index) => `worksheets/sheet${index + 1}.xml`))),
  };
  sheets.forEach((sheet, index) => {
    parts[`xl/worksheets/sheet${index + 1}.xml`] = typeof sheet === 'string' ? strToU8(sheet) : sheet;
  });
  if (sharedStrings !== undefined) {
    parts['xl/sharedStrings.xml'] = strToU8(sharedStrings);
  }
  return zipSync(parts, { level: 9 });
}

/** A one-sheet .xlsx from rows of cells. */
export function xlsx(rows: FixtureCell[][]): Uint8Array {
  return xlsxOf([sheetXml(rows)]);
}
