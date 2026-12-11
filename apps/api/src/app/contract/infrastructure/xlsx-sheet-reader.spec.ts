import { hostileWorkbooks, HIDDEN } from './zip-fixtures';
import { strToU8, unzipSync, Zip, ZipDeflate, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { ContractImportFileException } from '../domain/contract-import.exceptions';
import { letter, sheetXml, xlsx, xlsxOf } from './xlsx-fixtures';
import { planContractImport } from '../domain/contract-import';
import {
  type ReadPace,
  READ_PACE,
  readFirstSheet,
  readWorkbook,
  SHEET_LIMITS,
  SHEET_NAME_MAX,
  type SheetLimits,
  XlsxSheetReader,
} from './xlsx-sheet-reader';
import { planWorkbookImport, sheetsWanted } from '../domain/contract-import';

/**
 * Reads with a deadline no loaded test run reaches: what a test checks is the
 * limit it names, never how fast the machine is. The deadline has its own
 * test, on a clock of its own.
 */
const ROOMY: SheetLimits = { ...SHEET_LIMITS, deadlineMs: 10 * 60_000 };
const read = (bytes: Uint8Array, limits: SheetLimits = ROOMY, pace?: ReadPace) => readFirstSheet(bytes, limits, pace);

/** The problem a file is refused for, or null when it is read. */
async function refusal(read: () => Promise<unknown>): Promise<string | null> {
  try {
    await read();
    return null;
  } catch (error) {
    if (error instanceof ContractImportFileException) {
      return error.problem;
    }
    throw error;
  }
}

const texts = async (bytes: Uint8Array) =>
  (await read(bytes)).map((row) => Array.from(row.cells, (cell) => cell?.text ?? ''));

describe('readFirstSheet — what it reads', () => {
  it('reads inline text, numbers as stored, and leaves empty rows out', async () => {
    const rows = await read(xlsx([['N°', 'Désignation'], [], ['3.2.1', 1234.5]]));

    expect(rows.map((row) => row.row)).toEqual([1, 3]);
    expect(rows[1]?.cells[0]).toEqual({ text: '3.2.1', kind: 'text' });
    expect(rows[1]?.cells[1]).toEqual({ text: '1234.5', kind: 'number' });
  });

  it('reads the shared strings, rich runs put together, phonetic hints left out', async () => {
    const shared =
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<si><t>Grave</t></si>' +
      '<si><r><t>Couche </t></r><r><t>de base</t></r><rPh><t>x</t></rPh></si>' +
      '</sst>';
    const sheet = sheetXml([[{ raw: '<c r="A1" t="s"><v>1</v></c>' }, { raw: '<c r="B1" t="s"><v>0</v></c>' }]]);

    expect(await texts(xlsxOf([sheet], shared))).toEqual([['Couche de base', 'Grave']]);
  });

  it('takes a formula’s cached value, and never computes one', async () => {
    const [row] = await read(xlsx([[{ formula: 'B2*C2', cached: 42 }, { formula: 'SUM(A1:A9)' }]]));

    expect(row?.cells[0]).toEqual({ text: '42', kind: 'number' });
    expect(row?.cells[1]).toEqual({ text: '', kind: 'text', formulaWithoutValue: true });
  });

  it('reads the workbook’s first sheet, wherever its part lies', async () => {
    expect(await texts(xlsxOf([sheetXml([['first']]), sheetXml([['second']])]))).toEqual([['first']]);
  });

  it('reads tags whatever prefix their writer gave them', async () => {
    const prefixed =
      '<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>' +
      '<x:row r="1"><x:c r="B1"><x:v>7</x:v></x:c></x:row></x:sheetData></x:worksheet>';

    expect(await texts(xlsxOf([prefixed]))).toEqual([['', '7']]);
  });
});

describe('readFirstSheet — what it refuses', () => {
  it('refuses anything that is not a zip, whatever its name', async () => {
    expect(await refusal(() => read(strToU8('N°;Désignation\n3.2.1;Grave')))).toBe('notXlsx');
    // An old .xls: a compound file, not a zip.
    expect(await refusal(() => read(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])))).toBe(
      'notXlsx',
    );
  });

  it('refuses a zip that is no workbook', async () => {
    expect(await refusal(() => read(zipSync({ 'a.txt': strToU8('hello') })))).toBe('unreadable');
  });

  it('stops a zip that inflates past the budget — a few hundred kilobytes for 40 MB', async () => {
    const header = strToU8('<worksheet><sheetData>');
    const bomb = new Uint8Array(40 * 1024 * 1024).fill(0x20);
    bomb.set(header, 0);
    const bytes = xlsxOf([bomb]);

    expect(bytes.length).toBeLessThan(CONTRACT_FILE_BYTES);
    // Stopped by what it inflated, not by the clock: the deadline is out of reach here.
    expect(await refusal(() => read(bytes))).toBe('tooLarge');
  }, 30_000);

  it('lets the server’s other work run while it reads — counted in turns and slices, not in milliseconds', async () => {
    // Numbers that do not compress away: some 10 slices of deflated input,
    // read in a few milliseconds — the test lasts no longer under load.
    let seed = 42;
    const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648);
    const rows = Array.from({ length: 200 }, () => Array.from({ length: 4 }, () => next()));
    const bytes = xlsx(rows);
    expect(bytes.length).toBeGreaterThan(8 * 512);

    const turnsWhileReading = async (pace: ReadPace) => {
      let others = 0;
      let reading = true;
      const other = () => {
        others += 1;
        if (reading) {
          setImmediate(other);
        }
      };
      setImmediate(other);
      const rows = await read(bytes, ROOMY, pace);
      reading = false;
      expect(rows).toHaveLength(200);
      return others;
    };

    // A clock that advances one slice at a time and says « long enough » at
    // each: the read lets the others run between its slices.
    let slices = 0;
    expect(await turnsWhileReading({ now: () => (slices += 1), yieldAfterMs: 1 })).toBeGreaterThanOrEqual(4);
    // And the clock decides: one that never says « long enough » leaves no turn.
    expect(await turnsWhileReading({ now: () => 0, yieldAfterMs: 1 })).toBeLessThanOrEqual(1);
  });

  it('stops at the first row past the limit — a sheet five times too long', async () => {
    const rows = Array.from({ length: 5 * SHEET_LIMITS.rows }, (_, index) => `<row r="${index + 1}"><c r="A${index + 1}"><v>${index}</v></c></row>`);
    const sheet = `<worksheet><sheetData>${rows.join('')}</sheetData></worksheet>`;

    expect(await refusal(() => read(xlsxOf([sheet])))).toBe('tooManyRows');
  });

  it('refuses a value past the twentieth column, a cell past 500 characters', async () => {
    const wide = Array.from({ length: 21 }, (_, column) => letter(column));
    expect(await refusal(() => read(xlsx([wide])))).toBe('tooManyColumns');
    expect(await refusal(() => read(xlsx([['x'.repeat(501)]])))).toBe('cellTooLong');
  });

  it('refuses a far column, or a reference that is not one, at once — whatever the cell holds', async () => {
    const sheetOf = (...cells: string[]) =>
      sheetXml([[{ raw: '<c r="A1" t="inlineStr"><is><t>N°</t></is></c>' }], cells.map((raw) => ({ raw }))]);
    const cases: [string, string][] = [
      ['<c r="ZZZ2"><f>A1</f></c>', 'tooManyColumns'],
      ['<c r="XFD2"><v>1</v></c>', 'tooManyColumns'],
      ['<c r="FXSHRXX2"><f>A1</f></c>', 'unreadable'],
      ['<c r="ZZZZ2"><v>1</v></c>', 'unreadable'],
      ['<c r="2"><f>A1</f></c>', 'unreadable'],
      ['<c r="A"><v>1</v></c>', 'unreadable'],
    ];
    for (const [cell, problem] of cases) {
      // Counted, not timed: the cells met, and the columns a row grew by.
      const work = { steps: 0 };
      const started = Date.now();
      expect(await refusal(() => read(xlsxOf([sheetOf(cell)]), ROOMY, { ...READ_PACE, work }))).toBe(problem);
      // On the header row too: the first row is where the plan looks.
      expect(await refusal(() => read(xlsxOf([sheetXml([[{ raw: cell.replace('2"', '1"') }]])]), ROOMY, { ...READ_PACE, work }))).toBe(problem);
      // The header's one cell, kept; the far one met, and refused before any row grows to it.
      expect(work.steps).toBeLessThanOrEqual(4);
      expect(Date.now() - started).toBeLessThan(2_000);
    }
  });

  it('ignores an empty cell past the columns read, as some writers leave them', async () => {
    const sheet = sheetXml([[{ raw: '<c r="A1"><v>7</v></c><c r="ZZ1" s="3"/>' }]]);
    const [row] = await read(xlsxOf([sheet]));
    expect(row?.cells.length).toBe(1);
  });

  it('refuses a too long shared string only when a cell reads it', async () => {
    const shared = `<sst><si><t>${'x'.repeat(600)}</t></si><si><t>ok</t></si></sst>`;
    const unused = sheetXml([[{ raw: '<c r="A1" t="s"><v>1</v></c>' }]]);
    const used = sheetXml([[{ raw: '<c r="A1" t="s"><v>0</v></c>' }]]);

    expect(await texts(xlsxOf([unused], shared))).toEqual([['ok']]);
    expect(await refusal(() => read(xlsxOf([used], shared)))).toBe('cellTooLong');
  });

  it('refuses a document type: no entity is ever expanded', async () => {
    const laughs =
      '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]>' +
      '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&lol2;</t></is></c></row></sheetData></worksheet>';

    expect(await refusal(() => read(xlsxOf([laughs])))).toBe('unreadable');
  });

  it('gives up past its deadline — on the read’s own clock, whatever the machine', async () => {
    // A clock that moves a second each time it is read: past two seconds within the read.
    let now = 0;
    const slow: ReadPace = { now: () => (now += 1_000), yieldAfterMs: 60_000 };
    expect(await refusal(() => read(xlsx([['x']]), SHEET_LIMITS, slow))).toBe('tooSlow');
    // The same file, on a clock that stands still: read.
    expect(await refusal(() => read(xlsx([['x']]), SHEET_LIMITS, { now: () => 0, yieldAfterMs: 60_000 }))).toBeNull();
  });
});

describe('readWorkbook — several sheets (docs/28)', () => {
  const schedule = sheetXml([
    ['N°', 'Désignation', 'U', 'Quantité'],
    ['1', 'Grave', 'm3', 10],
    ['2', 'Enrobé', 't', 5],
  ]);
  const empty = sheetXml([]);
  const names = ['Fiche marché', 'Vide', 'Bordereau'];

  it('lists every sheet in the workbook’s order, and reads only those wanted — an empty one read as no rows', async () => {
    const bytes = xlsxOf([sheetXml([['Marché n° 12/2026']]), empty, schedule], undefined, names);
    const sheets = await readWorkbook(bytes, ({ index }) => index !== 0, ROOMY);
    expect(sheets.map(({ index, name, problem }) => ({ index, name, problem }))).toEqual([
      { index: 0, name: 'Fiche marché', problem: null },
      { index: 1, name: 'Vide', problem: null },
      { index: 2, name: 'Bordereau', problem: null },
    ]);
    expect(sheets.map(({ rows }) => rows?.length ?? null)).toEqual([null, 0, 3]);
  });

  it('says an annex past a limit on that sheet only: the file is read, and refused only if that sheet is the one imported', async () => {
    const tall = sheetXml(Array.from({ length: 4 }, (_, index) => [`ligne ${index}`]));
    const bytes = xlsxOf([schedule, tall], undefined, ['Bordereau', 'Annexe']);
    const sheets = await readWorkbook(bytes, () => true, { ...ROOMY, rows: 3 });
    expect(sheets.map(({ problem }) => problem)).toEqual([null, 'tooManyRows']);
    expect(sheets[1]!.rows).toBeNull();

    const plan = planWorkbookImport(sheets, {}, new Set(), false);
    expect(plan.sheet).toBe(0);
    expect(plan.lines.map(({ number }) => number)).toEqual(['1', '2']);
    expect(() => planWorkbookImport(sheets, { sheet: 1 }, new Set(), false)).toThrow(
      expect.objectContaining({ problem: 'tooManyRows' }),
    );
  });

  it('opens a part of the zip once: a part written twice refuses the file, its rows never read twice over', async () => {
    const sound = unzipSync(xlsxOf([schedule], undefined, ['Bordereau']));
    /** The parts given, in order, the same name allowed twice: a zip program never writes that, a forged file may. */
    const zipOf = (parts: [string, Uint8Array][]): Uint8Array => {
      const chunks: Uint8Array[] = [];
      const zip = new Zip((error, chunk) => {
        if (error) {
          throw error;
        }
        chunks.push(chunk);
      });
      for (const [name, data] of parts) {
        const file = new ZipDeflate(name);
        zip.add(file);
        file.push(data, true);
      }
      zip.end();
      return Uint8Array.from(chunks.flatMap((chunk) => [...chunk]));
    };
    const sheetPart = 'xl/worksheets/sheet1.xml';
    const base = Object.entries(sound).filter(([name]) => name !== sheetPart) as [string, Uint8Array][];
    const once = zipOf([...base, [sheetPart, sound[sheetPart]!]]);
    const twice = zipOf([...base, [sheetPart, sound[sheetPart]!], [sheetPart, sound[sheetPart]!]]);

    expect(await refusal(() => readWorkbook(once, () => true, ROOMY))).toBeNull();
    expect(await refusal(() => readWorkbook(twice, () => true, ROOMY))).toBe('unreadable');
    // Twice the workbook itself: the same.
    const workbook = 'xl/workbook.xml';
    const rest = Object.entries(sound).filter(([name]) => name !== workbook) as [string, Uint8Array][];
    expect(await refusal(() => readWorkbook(zipOf([[workbook, sound[workbook]!], [workbook, sound[workbook]!], ...rest]), () => true, ROOMY))).toBe(
      'unreadable',
    );
  });

  it.each(Object.entries(hostileWorkbooks()))('never reads a part its index does not list: a workbook with %s', async (_case, { bytes, laidOut }) => {
    const read = await readWorkbook(bytes, () => true, ROOMY).then(
      (sheets) => JSON.stringify(sheets),
      (error: unknown) => (error as ContractImportFileException).problem,
    );
    expect(read).not.toContain(HIDDEN);
    // Laid out as its index says: read, its own sheet whole; otherwise refused.
    expect(laidOut ? read.includes('VISIBLE') : read === 'unreadable').toBe(true);
  });

  it('refuses a part whose descriptor says another CRC than the index', async () => {
    const described = Buffer.from(hostileWorkbooks()['a record inside stored data, its sizes after it']!.bytes);
    const at = described.lastIndexOf(Buffer.from([0x50, 0x4b, 0x07, 0x08]));
    described.writeUInt32LE(described.readUInt32LE(at + 4) ^ 1, at + 4);
    expect(await refusal(() => readWorkbook(described, () => true, ROOMY))).toBe('unreadable');
  });

  it('gives a sheet’s name cleaned as any imported text, and cut to its maximum', async () => {
    const long = `${'B'.repeat(SHEET_NAME_MAX)}${'x'.repeat(5_000)}`;
    const bytes = xlsxOf([schedule, empty], undefined, [long, 'Lot\n2\u200f']);
    const [first, second] = await readWorkbook(bytes, () => false, ROOMY);
    expect(first!.name).toBe('B'.repeat(SHEET_NAME_MAX));
    expect(second!.name).toBe('Lot 2');
  });

  it('reads a tender’s workbook as it comes: the schedule with a « Chapitre » column, the chapters’ titles on their own sheet', async () => {
    const bytes = xlsxOf(
      [
        sheetXml([
          ['N°', 'Désignation', 'U', 'Quantité', 'PU', 'Chapitre', 'Page'],
          ['A.1', 'Scarification de chaussée', 'm2', 1200, '', 'A', 3],
          ['B.1', 'Bordures T2', 'ml', 400, '', 'B', 4],
        ]),
        sheetXml([['Numéro', 'Intitulé'], ['A', 'Construction des chaussées'], ['B', 'Construction de trottoirs'], ['C', 'Divers']]),
        sheetXml([['Contrôle', 'Fréquence']]),
        sheetXml([['Maître d’ouvrage', 'Commune']]),
      ],
      undefined,
      ['Bordereau', 'Chapitres', 'Contrôles', 'Fiche marché'],
    );
    const plan = planWorkbookImport(await new XlsxSheetReader().read(bytes, sheetsWanted({})), {}, new Set(), false);
    expect(plan.sheet).toBe(0);
    expect(plan.lines.map(({ number, sectionKey }) => [number, sectionKey])).toEqual([
      ['A.1', 'A'],
      ['B.1', 'B'],
    ]);
    expect(plan.sections).toEqual([
      { key: 'A', number: 'A', label: 'Construction des chaussées', row: null },
      { key: 'B', number: 'B', label: 'Construction de trottoirs', row: null },
    ]);
  });

  it('refuses a workbook listing more sheets than the limit', async () => {
    const bytes = xlsxOf([empty, empty, empty]);
    expect(await refusal(() => readWorkbook(bytes, () => false, { ...ROOMY, sheets: 2 }))).toBe('tooManySheets');
    expect(await refusal(() => readWorkbook(bytes, () => false, { ...ROOMY, sheets: 3 }))).toBeNull();
  });

  it('proposes, from a real file, the sheet with the most items: an empty sheet and an annex first are passed by', async () => {
    const bytes = xlsxOf([sheetXml([['Marché n° 12/2026']]), empty, schedule], undefined, names);
    const plan = planWorkbookImport(await new XlsxSheetReader().read(bytes, sheetsWanted({})), {}, new Set(), false);
    expect(plan.sheets).toEqual([
      { index: 0, name: 'Fiche marché', itemRows: 0 },
      { index: 1, name: 'Vide', itemRows: 0 },
      { index: 2, name: 'Bordereau', itemRows: 2 },
    ]);
    expect(plan.sheet).toBe(2);
  });
});

/** What the route lets in, compressed. */
const CONTRACT_FILE_BYTES = 2 * 1024 * 1024;

describe('a schedule file, read then planned', () => {
  it('becomes items, numbers kept as text and prices in millimes', async () => {
    const bytes = xlsx([
      ['Bordereau des prix'],
      ['N°', 'Désignation', 'Unité', 'Quantité', 'Prix unitaire'],
      ['3.10', 'Grave concassée', 'm3', 1850, '42,500'],
      ['3.2', 'Enrobé', 't', { formula: 'B1*2', cached: '12' }, 95],
    ]);
    const [sheet] = await new XlsxSheetReader().read(bytes, () => true);
    const plan = planContractImport(sheet!.rows!, new Set(), true);
    expect(plan.problems).toEqual([]);
    expect(plan.lines).toEqual([
      { row: 3, number: '3.10', label: 'Grave concassée', unit: 'm3', contractQuantity: 1850, unitPrice: 42500, sectionKey: null },
      { row: 4, number: '3.2', label: 'Enrobé', unit: 't', contractQuantity: 12, unitPrice: 95000, sectionKey: null },
    ]);
  });
});

