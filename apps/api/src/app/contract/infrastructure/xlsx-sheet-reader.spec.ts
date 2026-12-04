import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { ContractImportFileException } from '../domain/contract-import.exceptions';
import { letter, sheetXml, xlsx, xlsxOf } from './xlsx-fixtures';
import { planContractImport } from '../domain/contract-import';
import { readFirstSheet, SHEET_LIMITS, XlsxSheetReader } from './xlsx-sheet-reader';

/** The problem a file is refused for, or null when it is read. */
function refusal(read: () => unknown): string | null {
  try {
    read();
    return null;
  } catch (error) {
    if (error instanceof ContractImportFileException) {
      return error.problem;
    }
    throw error;
  }
}

const texts = (bytes: Uint8Array) =>
  readFirstSheet(bytes).map((row) => Array.from(row.cells, (cell) => cell?.text ?? ''));

describe('readFirstSheet — what it reads', () => {
  it('reads inline text, numbers as stored, and leaves empty rows out', () => {
    const rows = readFirstSheet(xlsx([['N°', 'Désignation'], [], ['3.2.1', 1234.5]]));

    expect(rows.map((row) => row.row)).toEqual([1, 3]);
    expect(rows[1]?.cells[0]).toEqual({ text: '3.2.1', kind: 'text' });
    expect(rows[1]?.cells[1]).toEqual({ text: '1234.5', kind: 'number' });
  });

  it('reads the shared strings, rich runs put together, phonetic hints left out', () => {
    const shared =
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<si><t>Grave</t></si>' +
      '<si><r><t>Couche </t></r><r><t>de base</t></r><rPh><t>x</t></rPh></si>' +
      '</sst>';
    const sheet = sheetXml([[{ raw: '<c r="A1" t="s"><v>1</v></c>' }, { raw: '<c r="B1" t="s"><v>0</v></c>' }]]);

    expect(texts(xlsxOf([sheet], shared))).toEqual([['Couche de base', 'Grave']]);
  });

  it('takes a formula’s cached value, and never computes one', () => {
    const [row] = readFirstSheet(xlsx([[{ formula: 'B2*C2', cached: 42 }, { formula: 'SUM(A1:A9)' }]]));

    expect(row?.cells[0]).toEqual({ text: '42', kind: 'number' });
    expect(row?.cells[1]).toEqual({ text: '', kind: 'text', formulaWithoutValue: true });
  });

  it('reads the workbook’s first sheet, wherever its part lies', () => {
    expect(texts(xlsxOf([sheetXml([['first']]), sheetXml([['second']])]))).toEqual([['first']]);
  });

  it('reads tags whatever prefix their writer gave them', () => {
    const prefixed =
      '<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>' +
      '<x:row r="1"><x:c r="B1"><x:v>7</x:v></x:c></x:row></x:sheetData></x:worksheet>';

    expect(texts(xlsxOf([prefixed]))).toEqual([['', '7']]);
  });
});

describe('readFirstSheet — what it refuses', () => {
  it('refuses anything that is not a zip, whatever its name', () => {
    expect(refusal(() => readFirstSheet(strToU8('N°;Désignation\n3.2.1;Grave')))).toBe('notXlsx');
    // An old .xls: a compound file, not a zip.
    expect(refusal(() => readFirstSheet(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])))).toBe(
      'notXlsx',
    );
  });

  it('refuses a zip that is no workbook', () => {
    expect(refusal(() => readFirstSheet(zipSync({ 'a.txt': strToU8('hello') })))).toBe('unreadable');
  });

  it('stops a zip that inflates past the budget — a few hundred kilobytes for 40 MB', () => {
    const header = strToU8('<worksheet><sheetData>');
    const bomb = new Uint8Array(40 * 1024 * 1024).fill(0x20);
    bomb.set(header, 0);
    const bytes = xlsxOf([bomb]);

    expect(bytes.length).toBeLessThan(CONTRACT_FILE_BYTES);
    const started = Date.now();
    expect(refusal(() => readFirstSheet(bytes))).toBe('tooLarge');
    expect(Date.now() - started).toBeLessThan(SHEET_LIMITS.deadlineMs);
  });

  it('stops at the first row past the limit — a sheet of 100 000 rows', () => {
    const rows = Array.from({ length: 100_000 }, (_, index) => `<row r="${index + 1}"><c r="A${index + 1}"><v>${index}</v></c></row>`);
    const sheet = `<worksheet><sheetData>${rows.join('')}</sheetData></worksheet>`;

    expect(refusal(() => readFirstSheet(xlsxOf([sheet])))).toBe('tooManyRows');
  });

  it('refuses a value past the twentieth column, a cell past 500 characters', () => {
    const wide = Array.from({ length: 21 }, (_, column) => letter(column));
    expect(refusal(() => readFirstSheet(xlsx([wide])))).toBe('tooManyColumns');
    expect(refusal(() => readFirstSheet(xlsx([['x'.repeat(501)]])))).toBe('cellTooLong');
  });

  it('refuses a too long shared string only when a cell reads it', () => {
    const shared = `<sst><si><t>${'x'.repeat(600)}</t></si><si><t>ok</t></si></sst>`;
    const unused = sheetXml([[{ raw: '<c r="A1" t="s"><v>1</v></c>' }]]);
    const used = sheetXml([[{ raw: '<c r="A1" t="s"><v>0</v></c>' }]]);

    expect(texts(xlsxOf([unused], shared))).toEqual([['ok']]);
    expect(refusal(() => readFirstSheet(xlsxOf([used], shared)))).toBe('cellTooLong');
  });

  it('refuses a document type: no entity is ever expanded', () => {
    const laughs =
      '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]>' +
      '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&lol2;</t></is></c></row></sheetData></worksheet>';

    expect(refusal(() => readFirstSheet(xlsxOf([laughs])))).toBe('unreadable');
  });

  it('gives up past its deadline', () => {
    expect(refusal(() => readFirstSheet(xlsx([['x']]), { ...SHEET_LIMITS, deadlineMs: -1 }))).toBe('tooSlow');
  });
});

/** What the route lets in, compressed. */
const CONTRACT_FILE_BYTES = 2 * 1024 * 1024;

describe('a schedule file, read then planned', () => {
  it('becomes items, numbers kept as text and prices in millimes', () => {
    const bytes = xlsx([
      ['Bordereau des prix'],
      ['N°', 'Désignation', 'Unité', 'Quantité', 'Prix unitaire'],
      ['3.10', 'Grave concassée', 'm3', 1850, '42,500'],
      ['3.2', 'Enrobé', 't', { formula: 'B1*2', cached: '12' }, 95],
    ]);
    const plan = planContractImport(new XlsxSheetReader().read(bytes), new Set(), true);
    expect(plan.problems).toEqual([]);
    expect(plan.lines).toEqual([
      { row: 3, number: '3.10', label: 'Grave concassée', unit: 'm3', contractQuantity: 1850, unitPrice: 42500 },
      { row: 4, number: '3.2', label: 'Enrobé', unit: 't', contractQuantity: 12, unitPrice: 95000 },
    ]);
  });
});

