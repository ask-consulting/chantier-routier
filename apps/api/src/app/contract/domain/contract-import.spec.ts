import { describe, expect, it } from 'vitest';
import { CONTRACT_IMPORT_LIMITS } from '@chantia/shared';
import { ContractImportFileException } from './contract-import.exceptions';
import { ContractImportOptionException } from './contract-import.exceptions';
import {
  chapterLabelsOf,
  isChaptersSheet,
  isQuantityHeader,
  SECTION_LABEL_MAX,
  planContractImport,
  planWorkbookImport,
  sheetsWanted,
  type ImportCell,
  type ImportRow,
} from './contract-import';
import type { ImportSheet } from './sheet-reader.port';

/** Rows from plain values: a string is text, a number is as the spreadsheet stores it. */
const rows = (...values: (string | number | ImportCell | null)[][]): ImportRow[] =>
  values.map((cells, index) => ({
    row: index + 1,
    cells: cells.map((value) =>
      value === null
        ? undefined
        : typeof value === 'object'
          ? value
          : { text: String(value), kind: typeof value === 'number' ? ('number' as const) : ('text' as const) },
    ),
  }));

const HEADER = ['N°', 'Désignation', 'Unité', 'Quantité', 'P.U.'];

describe('planContractImport', () => {
  it('cleans the texts of the file rather than refusing it, and counts the cells cleaned', () => {
    const RLM = String.fromCodePoint(0x200f);
    const plan = planContractImport(
      rows(HEADER, [`3.1${RLM}`, 'Grave concassée\n0/31,5', 'm3', 10, 1], ['3.2', `${RLM}طبقة أساس${RLM}`, 'm2', 5, 1], ['3.3', '  Enrobé   BB ', ' t ', 2, 1]),
      new Set(),
      true,
    );

    expect(plan.problems).toEqual([]);
    expect(plan.lines.map(({ number, label, unit }) => ({ number, label, unit }))).toEqual([
      { number: '3.1', label: 'Grave concassée 0/31,5', unit: 'm3' },
      { number: '3.2', label: 'طبقة أساس', unit: 'm2' },
      { number: '3.3', label: 'Enrobé BB', unit: 't' },
    ]);
    // The number and the label of the first row, the label of the second: spaces alone do not count.
    expect(plan.cleanedCells).toBe(3);
  });

  it('finds the header under a title, and reads each line into an item', () => {
    const plan = planContractImport(
      rows(['Bordereau des prix — lot 2'], HEADER, ['3.2.1', 'Grave concassée', 'm3', 1850, 42.5], ['3.10', 'Enrobé', 't', '1 234,5', '٤٢']),
      new Set(),
      true,
    );

    expect(plan.problems).toEqual([]);
    expect(plan.lines).toEqual([
      { row: 3, number: '3.2.1', label: 'Grave concassée', unit: 'm3', contractQuantity: 1850, unitPrice: 42500, sectionKey: null },
      { row: 4, number: '3.10', label: 'Enrobé', unit: 't', contractQuantity: 1234.5, unitPrice: 42000, sectionKey: null },
    ]);
    expect(plan.pricesIgnored).toBe(false);
  });

  it('reads the columns in any order, and without a price column', () => {
    const plan = planContractImport(
      rows(['الكمية', 'الوحدة', 'البيان', 'رقم'], [12, 'u', 'Regard', 'A-1']),
      new Set(),
      true,
    );
    expect(plan.lines).toEqual([{ row: 2, number: 'A-1', label: 'Regard', unit: 'u', contractQuantity: 12, sectionKey: null }]);
  });

  it('returns no price without the right to see them — not even the file’s — and says they were left out', () => {
    const plan = planContractImport(rows(HEADER, ['1', 'Grave', 'm3', 10, 99]), new Set(), false);

    expect(plan.lines[0]).not.toHaveProperty('unitPrice');
    expect(JSON.stringify(plan)).not.toContain('99');
    expect(plan.pricesIgnored).toBe(true);
  });

  it('says each problem on its row and column', () => {
    const plan = planContractImport(
      rows(
        HEADER,
        ['1', '', 'm3', 10],
        ['2', 'Grave', 'm3', 'dix'],
        ['3', 'Grave', 'm3', 1.0005],
        ['4', 'Grave', 'm3', -1],
        ['5', 'Grave', 'm3', { text: '', kind: 'text', formulaWithoutValue: true }],
        ['6', 'Grave', 'm3', { text: '#REF!', kind: 'error' }],
        ['7', 'Grave', 'm3', 10, 1.2345],
        ['1', 'Doublon', 'm3', 1],
        ['8', 'Déjà là', 'm3', 1],
      ),
      new Set(['8']),
      true,
    );

    expect(plan.problems).toEqual([
      { row: 2, field: 'label', code: 'form.errors.required' },
      { row: 3, field: 'contractQuantity', code: 'contractImport.errors.notANumber' },
      { row: 4, field: 'contractQuantity', code: 'contractImport.errors.tooPrecise' },
      { row: 5, field: 'contractQuantity', code: 'contractImport.errors.outOfRange' },
      { row: 6, field: 'contractQuantity', code: 'contractImport.errors.formulaWithoutValue' },
      { row: 7, field: 'contractQuantity', code: 'contractImport.errors.cellError' },
      { row: 8, field: 'unitPrice', code: 'contractImport.errors.tooPrecise' },
      { row: 9, field: 'number', code: 'contractImport.errors.duplicateNumber' },
      { row: 10, field: 'number', code: 'contractImport.errors.numberTaken' },
    ]);
    expect(plan.lines).toEqual([]);
  });

  it('keeps a number as text, and tidies its spaces as a typed one', () => {
    const plan = planContractImport(rows(HEADER, ['  3   2  ', 'Grave', 'm3', 1]), new Set(), true);
    expect(plan.lines[0]?.number).toBe('3 2');
  });

  it('reads past a floating point remainder, not past a real fourth decimal', () => {
    const plan = planContractImport(rows(HEADER, ['1', 'Grave', 'm3', 0.30000000000000004]), new Set(), true);
    expect(plan.lines[0]?.contractQuantity).toBe(0.3);
  });

  it('skips the rows that hold nothing in the columns read', () => {
    const plan = planContractImport(rows(HEADER, [null, null, null, null, null, 'note en marge'], ['1', 'Grave', 'm3', 1]), new Set(), true);
    expect(plan.lines.map((line) => line.row)).toEqual([3]);
  });

  it('refuses a sheet without the four columns, or with no line at all', () => {
    const problemOf = (read: () => unknown) => {
      try {
        read();
      } catch (error) {
        return (error as ContractImportFileException).problem;
      }
      return null;
    };
    expect(problemOf(() => planContractImport(rows(['N°', 'Désignation', 'Quantité'], ['1', 'x', 2]), new Set(), true))).toBe('noHeader');
    expect(problemOf(() => planContractImport(rows(HEADER), new Set(), true))).toBe('empty');
  });

  it('keeps quantities and prices within the schedule’s bounds', () => {
    const plan = planContractImport(
      rows(HEADER, ['1', 'Grave', 'm3', 10_000_000, 900_000], ['2', 'Grave', 'm3', 10_000_001, 1], ['3', 'Grave', 'm3', 1, 900_000.001]),
      new Set(),
      true,
    );
    expect(plan.lines.map((line) => line.unitPrice)).toEqual([900_000_000]);
    expect(plan.problems).toEqual([
      { row: 3, field: 'contractQuantity', code: 'contractImport.errors.outOfRange' },
      { row: 4, field: 'unitPrice', code: 'contractImport.errors.outOfRange' },
    ]);
  });
});

describe('planWorkbookImport — the sheet and the quantity column (docs/28)', () => {
  const sheet = (index: number, name: string, values: ImportRow[] | null, problem: ImportSheet['problem'] = null): ImportSheet => ({
    index,
    name,
    rows: values,
    problem,
  });
  const LOTS = ['N°', 'Désignation', 'U', 'Quantité', 'Qté Maj', 'Lot 2', 'Chapitre'];
  const schedule = rows(LOTS, ['1', 'Grave', 'm3', 10, 12, 4, 'A'], ['2', 'Enrobé', 't', 5, 6, 2, 'A']);

  it('knows a quantity column by its header, in French or Arabic, and nothing else', () => {
    for (const header of ['Quantité', 'Qté', 'QTE MAJ', 'Quantités lot 2', 'Lot 3', 'الكمية', 'كمية']) {
      expect([header, isQuantityHeader(header)]).toEqual([header, true]);
    }
    for (const header of ['Prix unitaire', 'Désignation', 'Lot', 'Lotissement', 'Qualité']) {
      expect([header, isQuantityHeader(header)]).toEqual([header, false]);
    }
  });

  it('proposes the rightmost quantity column, and reads the one asked for', () => {
    const proposed = planWorkbookImport([sheet(0, 'Bordereau', schedule)], {}, new Set(), false);
    expect(proposed.quantityColumns).toEqual([
      { index: 3, header: 'Quantité' },
      { index: 4, header: 'Qté Maj' },
      { index: 5, header: 'Lot 2' },
    ]);
    expect(proposed.quantityColumn).toBe(5);
    expect(proposed.lines.map(({ contractQuantity }) => contractQuantity)).toEqual([4, 2]);

    const asked = planWorkbookImport([sheet(0, 'Bordereau', schedule)], { quantityColumn: 3 }, new Set(), false);
    expect(asked.quantityColumn).toBe(3);
    expect(asked.lines.map(({ contractQuantity }) => contractQuantity)).toEqual([10, 5]);
  });

  it('names each line’s chapter from the « Chapitre » column, its label from the « Chapitres » sheet', () => {
    const chapters = rows(['Numéro', 'Intitulé'], ['A', 'Construction des chaussées'], ['B', 'Construction de trottoirs']);
    const plan = planWorkbookImport(
      [sheet(0, 'Bordereau', schedule), sheet(1, 'Chapitres', chapters)],
      {},
      new Set(),
      false,
    );
    expect(plan.lines.map(({ sectionKey }) => sectionKey)).toEqual(['A', 'A']);
    expect(plan.sections).toEqual([{ key: 'A', number: 'A', label: 'Construction des chaussées', row: null }]);
    // Without the sheet, the number is the label.
    expect(planWorkbookImport([sheet(0, 'Bordereau', schedule)], {}, new Set(), false).sections).toEqual([
      { key: 'A', number: 'A', label: 'A', row: null },
    ]);
  });

  it('refuses a quantity column that is not one, and a sheet the workbook does not have, on their own field', () => {
    for (const quantityColumn of [0, 6, 19]) {
      expect(() => planWorkbookImport([sheet(0, 'Bordereau', schedule)], { quantityColumn }, new Set(), false)).toThrow(
        expect.objectContaining({ problem: 'columnUnknown', fieldErrors: [expect.objectContaining({ field: 'quantityColumn' })] }),
      );
    }
    const refused = (() => {
      try {
        planWorkbookImport([sheet(0, 'Bordereau', schedule)], { sheet: 1 }, new Set(), false);
      } catch (error) {
        return error;
      }
      return null;
    })();
    expect(refused).toBeInstanceOf(ContractImportOptionException);
    expect(refused).toMatchObject({ problem: 'sheetUnknown', fieldErrors: [expect.objectContaining({ field: 'sheet', code: 'contractImport.errors.sheetUnknown' })] });
  });

  it('proposes the sheet with the most item rows, problems counted; the first on a tie; counts none past the counted sheets', () => {
    const one = rows(HEADER, ['1', 'Grave', 'm3', 10, 1]);
    const twoWithAProblem = rows(HEADER, ['1', 'Grave', 'm3', 10, 1], ['2', 'Enrobé', '', 5, 1]);
    const sheets = [
      sheet(0, 'Garde', rows(['Marché n° 12'])),
      sheet(1, 'Lot 1', one),
      sheet(2, 'Lot 2', twoWithAProblem),
      sheet(3, 'Lot 3', twoWithAProblem),
      ...Array.from({ length: 8 }, (_, offset) => sheet(4 + offset, `Annexe ${offset}`, offset + 4 < 10 ? [] : null)),
    ];
    const plan = planWorkbookImport(sheets, {}, new Set(), false);
    expect(plan.sheet).toBe(2);
    expect(plan.sheets!.map(({ itemRows }) => itemRows)).toEqual([0, 1, 2, 2, 0, 0, 0, 0, 0, 0, null, null]);
    expect(planWorkbookImport(sheets, { sheet: 1 }, new Set(), false).lines).toHaveLength(1);
  });

  it('reads the counted sheets, the one asked for and « Chapitres », no other', () => {
    const wanted = sheetsWanted({ sheet: 30 });
    expect([0, 9, 10, 29, 30, 31].map((index) => wanted({ index, name: 'x' }))).toEqual([true, true, false, false, true, false]);
    expect(wanted({ index: 40, name: 'Chapitres' })).toBe(true);
    expect(wanted({ index: 40, name: 'الأبواب' })).toBe(true);
  });

  it('refuses the file when no sheet is a schedule, as with one sheet', () => {
    expect(() => planWorkbookImport([sheet(0, 'Garde', rows(['Marché'])), sheet(1, 'Vide', [])], {}, new Set(), false)).toThrow(
      expect.objectContaining({ problem: 'noHeader' }),
    );
  });

  it('wants a quantity column under the header: without one, it is not a schedule', () => {
    expect(() => planContractImport(rows(['N°', 'Désignation', 'U', 'Prix'], ['1', 'Grave', 'm3', 10]), new Set(), false)).toThrow(
      expect.objectContaining({ problem: 'noHeader' }),
    );
  });
});

describe('planContractImport — chapters from heading rows and a « Chapitre » column (docs/28)', () => {
  const H = ['N°', 'Désignation', 'U', 'Quantité'];

  it('takes a row with a label but no unit nor quantity as a heading: the lines under it stand in its chapter', () => {
    const plan = planContractImport(
      rows(
        H,
        ['0.1', 'Installation de chantier', 'ft', 1],
        [null, 'A – Construction des chaussées'],
        ['1.1', 'Grave', 'm3', 10],
        ['B', 'Trottoirs'],
        ['2.1', 'Bordures', 'ml', 40],
        [null, 'Travaux divers sans numéro'],
        ['3.1', 'Panneaux', 'u', 4],
      ),
      new Set(),
      false,
    );
    expect(plan.problems).toEqual([]);
    expect(plan.lines.map(({ number, sectionKey }) => [number, sectionKey])).toEqual([
      ['0.1', null],
      ['1.1', 'A'],
      ['2.1', 'B'],
      ['3.1', 'row:7'],
    ]);
    expect(plan.sections).toEqual([
      { key: 'A', number: 'A', label: 'Construction des chaussées', row: 3 },
      { key: 'B', number: 'B', label: 'Trottoirs', row: 5 },
      { key: 'row:7', number: null, label: 'Travaux divers sans numéro', row: 7 },
    ]);
  });

  it('keeps only the chapters a line stands under: a heading followed by another, or by none, is not one', () => {
    const plan = planContractImport(
      rows(H, ['I', 'Lot 1'], ['A', 'Chaussées'], ['1.1', 'Grave', 'm3', 10], [null, 'Total général']),
      new Set(),
      false,
    );
    expect(plan.sections?.map(({ key }) => key)).toEqual(['A']);
  });

  it('still says a problem on a line short of its unit or its quantity only: that is no heading', () => {
    const plan = planContractImport(rows(H, ['1.1', 'Grave', '', 10], ['1.2', 'Enrobé', 't', '']), new Set(), false);
    expect(plan.problems.map(({ row, field }) => [row, field])).toEqual([
      [2, 'unit'],
      [3, 'contractQuantity'],
    ]);
    expect(plan.sections).toEqual([]);
  });

  it('makes one chapter of a « Chapitre » cell and a heading of the same number; the cell wins over the heading above', () => {
    const plan = planContractImport(
      rows(
        [...H, 'Chapitre'],
        [null, 'A - Chaussées'],
        ['1.1', 'Grave', 'm3', 10, 'A'],
        ['2.1', 'Bordures', 'ml', 40, 'B'],
        ['9.9', 'Divers', 'u', 1, ''],
      ),
      new Set(),
      false,
      { chapterLabels: new Map([['B', 'Construction de trottoirs']]) },
    );
    expect(plan.lines.map(({ sectionKey }) => sectionKey)).toEqual(['A', 'B', 'A']);
    expect(plan.sections).toEqual([
      { key: 'A', number: 'A', label: 'Chaussées', row: 2 },
      { key: 'B', number: 'B', label: 'Construction de trottoirs', row: null },
    ]);
  });

  it('reads a « Chapitres » sheet under its first header naming a number and a title, in French or Arabic', () => {
    expect(chapterLabelsOf(rows(['Chapitres du marché'], ['Numéro', 'Intitulé'], ['A', 'Chaussées'], ['B', ''], ['A', 'Doublon']))).toEqual(
      new Map([['A', 'Chaussées']]),
    );
    expect(chapterLabelsOf(rows(['الرقم', 'العنوان'], ['أ', 'الطرقات']))).toEqual(new Map([['أ', 'الطرقات']]));
    expect(chapterLabelsOf(rows(['A', 'Chaussées']))).toEqual(new Map());
    expect(['Chapitres', ' chapitre ', 'الأبواب', 'Bordereau'].map(isChaptersSheet)).toEqual([true, true, true, false]);
  });

  it('keeps a chapter’s label to what the table holds, whichever names it: cut and ended « … » past it, never refused', () => {
    const at = 'é'.repeat(SECTION_LABEL_MAX);
    const past = `${'é'.repeat(SECTION_LABEL_MAX - 1)}xy`;
    const cut = `${'é'.repeat(SECTION_LABEL_MAX - 1)}…`;
    const labelsOf = (plan: { sections?: { label: string }[] }) => plan.sections?.map(({ label }) => label);
    // A heading row.
    const headed = (label: string) => planContractImport(rows(H, [null, label], ['1.1', 'Grave', 'm3', 10]), new Set(), false);
    expect(labelsOf(headed(at))).toEqual([at]);
    expect(labelsOf(headed(past))).toEqual([cut]);
    expect(headed(past).problems).toEqual([]);
    // A « Chapitre » cell, too long for a number: it is the label.
    const celled = (cell: string) => planContractImport(rows([...H, 'Chapitre'], ['1.1', 'Grave', 'm3', 10, cell]), new Set(), false);
    expect(labelsOf(celled(at))).toEqual([at]);
    expect(labelsOf(celled(past))).toEqual([cut]);
    // The « Chapitres » sheet.
    const sheet = (index: number, name: string, values: ImportRow[]): ImportSheet => ({ index, name, rows: values, problem: null });
    const named = (label: string) =>
      planWorkbookImport(
        [sheet(0, 'Bordereau', rows([...H, 'Chapitre'], ['1.1', 'Grave', 'm3', 10, 'A'])), sheet(1, 'Chapitres', rows(['Numéro', 'Intitulé'], ['A', label]))],
        {},
        new Set(),
        false,
      );
    expect(labelsOf(named(at))).toEqual([at]);
    expect(labelsOf(named(past))).toEqual([cut]);
    expect([...cut]).toHaveLength(SECTION_LABEL_MAX);
  });

  it('refuses, from its preview, a file naming more chapters than one import writes', () => {
    const headed = (count: number) =>
      rows(H, ...Array.from({ length: count }, (_, index) => [[null, `Chapitre ${index}`], [`${index}.1`, 'Grave', 'm3', 1]]).flat());
    expect(planContractImport(headed(CONTRACT_IMPORT_LIMITS.sections), new Set(), false).sections).toHaveLength(CONTRACT_IMPORT_LIMITS.sections);
    expect(() => planContractImport(headed(CONTRACT_IMPORT_LIMITS.sections + 1), new Set(), false)).toThrow(
      expect.objectContaining({ problem: 'tooManySections' }),
    );
  });

  it('keeps a long number folded into the label to what the table holds', () => {
    const plan = planContractImport(rows(H, ['X'.repeat(31), 'é'.repeat(495)], ['1', 'Grave', 'm3', 1]), new Set(), false);
    expect([...plan.sections![0]!.label].length).toBeLessThanOrEqual(SECTION_LABEL_MAX);
    expect(plan.sections![0]).toMatchObject({ number: null });
  });

  it('makes no chapter of a cell in error: the row is a line, its problem said', () => {
    const plan = planContractImport(
      rows(H, [null, { text: '#REF!', kind: 'error' }], ['1.1', 'Grave', 'm3', 10]),
      new Set(),
      false,
    );
    expect(plan.sections).toEqual([]);
    expect([...new Set(plan.problems.map(({ row }) => row))]).toEqual([2]);
    expect(plan.lines.map(({ number }) => number)).toEqual(['1.1']);
  });

  it('keeps a chapter number to what the table holds: a longer one is part of the label', () => {
    const long = 'X'.repeat(31);
    const plan = planContractImport(rows(H, [long, 'Chapitre long'], ['1', 'Grave', 'm3', 1]), new Set(), false);
    expect(plan.sections).toEqual([{ key: 'row:2', number: null, label: `${long} Chapitre long`, row: 2 }]);
  });
});

describe('planWorkbookImport — lines at 0 and warnings (docs/28, B2)', () => {
  const sheet = (index: number, name: string, sheetRows: ImportRow[]): ImportSheet => ({ index, name, rows: sheetRows, problem: null });
  const plan = (sheetRows: ImportRow[], options = {}, existingNumbers = new Set<string>(), existingSections = new Map<string, string>()) =>
    planWorkbookImport([sheet(0, 'Bordereau', sheetRows)], options, existingNumbers, true, existingSections);

  it('skips the lines at 0 and counts them, unless asked to import them at 0, marked', () => {
    const schedule = rows(HEADER, ['1.1', 'Déblais', 'm3', 10, 1], ['1.2', 'Remblais', 'm3', 0, 1], ['1.3', 'Purge', 'm3', '0,000', 1]);

    const skipped = plan(schedule);
    expect(skipped.lines.map(({ number }) => number)).toEqual(['1.1']);
    expect(skipped.zeroQuantityRows).toBe(2);
    expect(skipped.lines[0]).not.toHaveProperty('zeroQuantity');

    const kept = plan(schedule, { includeZeroRows: true });
    expect(kept.lines.map(({ number, contractQuantity, zeroQuantity }) => ({ number, contractQuantity, zeroQuantity }))).toEqual([
      { number: '1.1', contractQuantity: 10, zeroQuantity: undefined },
      { number: '1.2', contractQuantity: 0, zeroQuantity: true },
      { number: '1.3', contractQuantity: 0, zeroQuantity: true },
    ]);
    expect(kept.zeroQuantityRows).toBe(0);
  });

  it('takes no number for a line at 0 it skips: one already on the worksite, or twice, refuses nothing', () => {
    const skipped = plan(rows(HEADER, ['1.1', 'Déblais', 'm3', 10, 1], ['2', 'Autre lot', 'm3', 0, 1], ['1.1', 'Autre lot', 'm3', 0, 1]), {}, new Set(['2']));
    expect(skipped.problems).toEqual([]);
    expect(skipped.zeroQuantityRows).toBe(2);
    // Imported at 0, they are lines like any other: their numbers are checked.
    const kept = plan(rows(HEADER, ['1.1', 'Déblais', 'm3', 10, 1], ['2', 'Autre lot', 'm3', 0, 1]), { includeZeroRows: true }, new Set(['2']));
    expect(kept.problems).toEqual([{ row: 3, field: 'number', code: 'contractImport.errors.numberTaken' }]);
  });

  it('still says the problem of a line at 0: skipped only once it reads right', () => {
    const read = plan(rows(HEADER, ['1.1', 'Déblais', 'm3', 10, 1], ['1.2', '', 'm3', 0, 1]));
    expect(read.problems).toEqual([{ row: 3, field: 'label', code: 'form.errors.required' }]);
    expect(read.zeroQuantityRows).toBe(0);
  });

  it('warns of a unit off the list, kept as written — French, Arabic, the web’s own and « م٢ » are known', () => {
    const read = plan(rows(HEADER, ['1', 'a', 'M²', 1, 1], ['2', 'b', 'م٢', 1, 1], ['3', 'c', 'sac', 1, 1], ['4', 'd', 'palette', 1, 1], ['5', 'e', 'طن', 1, 1]));
    expect(read.warnings).toEqual([{ row: 5, code: 'contractImport.warnings.unknownUnit' }]);
    expect(read.lines.find(({ number }) => number === '4')?.unit).toBe('palette');
  });

  it('warns of a cell in error out of the columns read, once a row — never of one in a column read, which is a problem', () => {
    const error = (text: string): ImportCell => ({ text, kind: 'error' });
    const read = plan(
      rows(
        [...HEADER, 'Montant'],
        ['1', 'a', 'm', 1, 1, error('#REF!')],
        ['2', 'b', 'm', 1, 1, 2],
        ['3', 'c', 'm', error('#DIV/0!'), 1, error('#REF!')],
      ),
    );
    expect(read.warnings).toEqual([{ row: 2, code: 'contractImport.warnings.errorCellOutside' }]);
    expect(read.problems).toEqual([{ row: 4, field: 'contractQuantity', code: 'contractImport.errors.cellError' }]);
  });

  it('reads a price cell in error as nothing without the right to prices — no problem, no warning, nothing told of it', () => {
    const read = planWorkbookImport([sheet(0, 'Bordereau', rows(HEADER, ['1', 'a', 'm', 1, { text: '#REF!', kind: 'error' }]))], {}, new Set(), false);
    expect(read.problems).toEqual([]);
    expect(read.warnings).toEqual([]);
  });

  it('makes no chapter of a « Chapitre » cell in error: the line stands under the heading above, and it is said', () => {
    const read = plan(rows([...HEADER, 'Chapitre'], ['A', 'Terrassements'], ['1', 'a', 'm', 1, 1, { text: '#REF!', kind: 'error' }]));
    expect(read.sections!.map(({ key }) => key)).toEqual(['A']);
    expect(read.lines[0]?.sectionKey).toBe('A');
    expect(read.warnings).toEqual([{ row: 3, code: 'contractImport.warnings.errorCellOutside' }]);
  });

  it('warns of a chapter the worksite holds under another label: the worksite’s is kept, and given', () => {
    const read = plan(
      rows(HEADER, ['A', 'Terrassements'], ['A.1', 'Déblais', 'm3', 1, 1], ['B', 'CHAUSSÉE'], ['B.1', 'Grave', 'm3', 1, 1], ['C', 'Divers'], ['C.1', 'x', 'u', 1, 1]),
      {},
      new Set(),
      new Map([
        ['A', 'Terrassements généraux'],
        ['B', 'Chaussee'],
      ]),
    );
    // « CHAUSSÉE » and « Chaussee » are one label: as headers are compared.
    expect(read.warnings).toEqual([{ row: 2, code: 'contractImport.warnings.sectionLabelDiffers', params: { label: 'Terrassements généraux' } }]);
  });

  it('lists the warnings in the sheet’s order up to the bound, and counts those past it', () => {
    const many = CONTRACT_IMPORT_LIMITS.warnings + 3;
    const read = plan(rows(HEADER, ...Array.from({ length: many }, (_, index) => [String(index + 1), 'x', 'palette', 1, 1])));
    expect(read.warnings).toHaveLength(CONTRACT_IMPORT_LIMITS.warnings);
    expect(read.warnings!.map(({ row }) => row)).toEqual(Array.from({ length: CONTRACT_IMPORT_LIMITS.warnings }, (_, index) => index + 2));
    expect(read.warningsTruncated).toBe(3);
    const few = plan(rows(HEADER, ['1', 'x', 'palette', 1, 1]));
    expect(few).not.toHaveProperty('warningsTruncated');
  });
});

describe('planWorkbookImport — the printed totals and the totals worked out (docs/28, B2)', () => {
  const sheet = (sheetRows: ImportRow[]): ImportSheet => ({ index: 0, name: 'Bordereau', rows: sheetRows, problem: null });
  /** A made-up schedule, of the shape of a tender's: amounts in dinars, a subtotal, the grand totals at the bottom. */
  const SCHEDULE = rows(
    [...HEADER, 'Montant'],
    ['A', 'Terrassements'],
    ['A.1', 'Déblais', 'm3', 100, 12.5, 1250],
    ['A.2', 'Grave', 'm3', 40, 30.125, 1205],
    ['', 'Sous-total chapitre A', '', '', '', 2455],
    ['', 'Total HT', '', '', '', 2455],
    ['', 'TVA 19 %', '', '', '', 466.45],
    ['', 'Total TTC', '', '', '', '2 921,460'],
  );
  const MARKET = { vatPermille: 190, amountExclTax: 1_000_000 };

  it('reads the grand totals from the amount column — a subtotal is neither a total nor a chapter', () => {
    const read = planWorkbookImport([sheet(SCHEDULE)], {}, new Set(), true, new Map(), MARKET);
    expect(read.printedTotals).toEqual({ exclTax: 2_455_000, vat: 466_450, inclTax: 2_921_460 });
    expect(read.sections!.map(({ label }) => label)).toEqual(['Terrassements']);
    expect(read.lines.map(({ number }) => number)).toEqual(['A.1', 'A.2']);
    expect(read.problems).toEqual([]);
  });

  it('works the totals out line by line, the VAT from the market sheet’s rate, and says each one that differs — on its row, or the sheet’s', () => {
    const read = planWorkbookImport([sheet(SCHEDULE)], {}, new Set(), true, new Map(), MARKET);
    expect(read.totals).toEqual({ exclTax: 2_455_000, vat: 466_450, inclTax: 2_921_450 });
    expect(read.warnings).toEqual([
      { row: null, code: 'contractImport.warnings.totalMismatch', params: { total: 'exclTax', printed: 1_000_000, computed: 2_455_000, source: 'sheet' } },
      { row: 8, code: 'contractImport.warnings.totalMismatch', params: { total: 'inclTax', printed: 2_921_460, computed: 2_921_450 } },
    ]);
  });

  it('works out no VAT without the market sheet’s rate, and says no gap it cannot know', () => {
    const read = planWorkbookImport([sheet(SCHEDULE)], {}, new Set(), true, new Map(), null);
    expect(read.totals).toEqual({ exclTax: 2_455_000, vat: null, inclTax: null });
    expect(read.warnings).toEqual([]);
  });

  it('reads a total without an amount column as the row’s rightmost number, and in Arabic', () => {
    const read = planWorkbookImport(
      [sheet(rows(HEADER, ['1', 'a', 'u', 2, 10], ['', 'المجموع دون اعتبار الأداءات', '', '', 20], ['', 'الأداء على القيمة المضافة', '', '', 3.8], ['', 'المجموع باعتبار الأداءات', '', '', 23.8]))],
      {},
      new Set(),
      true,
      new Map(),
      { vatPermille: 190, amountExclTax: null },
    );
    expect(read.printedTotals).toEqual({ exclTax: 20_000, vat: 3_800, inclTax: 23_800 });
    expect(read.warnings).toEqual([]);
  });

  it('tells no amount at all without the right to prices: no totals, printed or worked out, no gap — the rows still skipped', () => {
    const read = planWorkbookImport([sheet(SCHEDULE)], {}, new Set(), false, new Map(), MARKET);
    expect(read).not.toHaveProperty('printedTotals');
    expect(read).not.toHaveProperty('totals');
    expect(read.warnings).toEqual([]);
    expect(read.lines.map(({ number }) => number)).toEqual(['A.1', 'A.2']);
    expect(JSON.stringify(read)).not.toMatch(/2455|2921|466|1000000/);
  });

  it('takes no subtotal for the grand total: a sheet printing only a chapter’s prints no total', () => {
    const read = planWorkbookImport(
      [sheet(rows([...HEADER, 'Montant'], ['1', 'a', 'u', 2, 10, 20], ['', 'Sous-total', '', '', '', 15], ['', 'Total du chapitre 1', '', '', '', 15]))],
      {},
      new Set(),
      true,
      new Map(),
      MARKET,
    );
    expect(read.printedTotals).toBeNull();
    expect(read.sections).toEqual([]);
    expect(read.warnings!.filter(({ row }) => row !== null)).toEqual([]);
  });

  it('reads a title naming the VAT as a chapter, not a total: its items stand under it', () => {
    const read = planWorkbookImport(
      [sheet(rows([...HEADER, 'Montant'], ['A', 'Travaux exonérés'], ['A.1', 'a', 'u', 1, 10, 10], ['B', 'Travaux soumis à TVA'], ['B.1', 'b', 'u', 1, 10, 10], ['', 'Total HT', '', '', '', 20]))],
      {},
      new Set(),
      true,
      new Map(),
      MARKET,
    );
    expect(read.lines.map(({ number, sectionKey }) => [number, sectionKey])).toEqual([
      ['A.1', 'A'],
      ['B.1', 'B'],
    ]);
    expect(read.printedTotals).toEqual({ exclTax: 20_000, vat: null, inclTax: null });
  });

  it('takes a row with an amount in the amount column for a total, whatever its first word', () => {
    const read = planWorkbookImport(
      [sheet(rows([...HEADER, 'Montant'], ['1', 'a', 'u', 2, 10, 20], ['', 'Soit TVA 19 %', '', '', '', 3.8]))],
      {},
      new Set(),
      true,
      new Map(),
      MARKET,
    );
    expect(read.printedTotals).toEqual({ exclTax: null, vat: 3_800, inclTax: null });
    expect(read.sections).toEqual([]);
  });

  it('takes no « Total A » for the amount excluding tax: with no grand total after it, no gap is said', () => {
    const read = planWorkbookImport(
      [sheet(rows([...HEADER, 'Montant'], ['A', 'Terrassements'], ['A.1', 'a', 'u', 2, 10, 20], ['', 'Total A', '', '', '', 15], ['', 'Total 3.2', '', '', '', 15], ['', 'Total II', '', '', '', 15]))],
      {},
      new Set(),
      true,
      new Map(),
      { vatPermille: 190, amountExclTax: null },
    );
    expect(read.printedTotals).toBeNull();
    expect(read.warnings).toEqual([]);
    // « Total général », « Montant HT »: grand totals.
    for (const label of ['Total général', 'Montant HT', 'Total hors taxes']) {
      const grand = planWorkbookImport([sheet(rows([...HEADER, 'Montant'], ['1', 'a', 'u', 2, 10, 20], ['', label, '', '', '', 20]))], {}, new Set(), true);
      expect(grand.printedTotals, label).toEqual({ exclTax: 20_000, vat: null, inclTax: null });
    }
  });

  it('reads « Total » or « المجموع » alone, and « Total HTVA », as the amount excluding tax — the commonest foot of a schedule', () => {
    for (const label of ['TOTAL', 'Total HTVA', 'Montant HTVA', 'المجموع', 'الجملة']) {
      const read = planWorkbookImport(
        [sheet(rows([...HEADER, 'Montant'], ['1', 'a', 'u', 2, 10, 20], ['', label, '', '', '', 20], ['', 'TVA 19 %', '', '', '', 3.8], ['', 'TOTAL TTC', '', '', '', 23.8]))],
        {},
        new Set(),
        true,
        new Map(),
        { vatPermille: 190, amountExclTax: null },
      );
      expect(read.printedTotals, label).toEqual({ exclTax: 20_000, vat: 3_800, inclTax: 23_800 });
      expect(read.warnings, label).toEqual([]);
    }
  });

  it('says a row starting « Total » it skips that is no total it knows — it may be an item short of its unit and quantity', () => {
    const read = planWorkbookImport(
      [sheet(rows([...HEADER, 'Montant'], ['1', 'a', 'u', 2, 10, 20], ['2', 'Total des bordures à reprendre', '', '', ''], ['', 'Montant des travaux'], ['3', 'b', 'u', 1, 10, 10]))],
      {},
      new Set(),
      false,
    );
    expect(read.warnings).toEqual([{ row: 3, code: 'contractImport.warnings.totalRowSkipped' }]);
    expect(read.lines.map(({ number }) => number)).toEqual(['1', '3']);
    // « Montant des travaux » is not skipped: read as before, a title.
    expect(read.sections!.map(({ label }) => label)).toEqual(['Montant des travaux']);
  });

  it('works out no total from a file without prices, and says null when the sheet prints none', () => {
    const read = planWorkbookImport([sheet(rows(['N°', 'Désignation', 'Unité', 'Quantité'], ['1', 'a', 'u', 2]))], {}, new Set(), true, new Map(), MARKET);
    expect(read).not.toHaveProperty('totals');
    expect(read.printedTotals).toBeNull();
    expect(read.warnings).toEqual([]);
  });
});
