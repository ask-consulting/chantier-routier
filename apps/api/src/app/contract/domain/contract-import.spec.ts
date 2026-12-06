import { describe, expect, it } from 'vitest';
import { ContractImportFileException } from './contract-import.exceptions';
import { planContractImport, type ImportCell, type ImportRow } from './contract-import';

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
      { row: 3, number: '3.2.1', label: 'Grave concassée', unit: 'm3', contractQuantity: 1850, unitPrice: 42500 },
      { row: 4, number: '3.10', label: 'Enrobé', unit: 't', contractQuantity: 1234.5, unitPrice: 42000 },
    ]);
    expect(plan.pricesIgnored).toBe(false);
  });

  it('reads the columns in any order, and without a price column', () => {
    const plan = planContractImport(
      rows(['الكمية', 'الوحدة', 'البيان', 'رقم'], [12, 'u', 'Regard', 'A-1']),
      new Set(),
      true,
    );
    expect(plan.lines).toEqual([{ row: 2, number: 'A-1', label: 'Regard', unit: 'u', contractQuantity: 12 }]);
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
