import { describe, expect, it } from 'vitest';
import { ContractImportFileException } from '../domain/contract-import.exceptions';
import { readWorkbook } from './xlsx-sheet-reader';
import { craftedZip, workbookEntries, type CraftedEntry } from './zip-fixtures';
import { zipIndex } from './zip-index';

/** Zips written byte by byte, of a workbook's shape: no real file. */
const ROOMY = { sheets: 10, rows: 100, columns: 20, cellChars: 1000, inflatedBytes: 10_000_000, sharedStrings: 100, deadlineMs: 10_000 };
const refused = (bytes: Buffer): boolean => {
  try {
    zipIndex(bytes);
    return false;
  } catch (error) {
    return error instanceof ContractImportFileException;
  }
};
const withPart = (part: Partial<CraftedEntry>) => craftedZip([...workbookEntries(), { name: 'docProps/custom.xml', data: Buffer.from('<x/>'), ...part }]);
const problem = (bytes: Buffer) =>
  readWorkbook(bytes, () => true, ROOMY).then(
    () => null,
    (error: unknown) => (error as ContractImportFileException).problem,
  );

describe('a zip read by its central index alone', () => {
  it('lists the parts of a workbook laid out as its index says', () => {
    expect([...zipIndex(craftedZip(workbookEntries())).keys()]).toContain('xl/workbook.xml');
    // An empty folder is no part.
    expect([...zipIndex(withPart({ name: 'xl/media/', data: Buffer.alloc(0) })).keys()]).not.toContain('xl/media/');
  });

  it('refuses a file split on disks, more entries than a workbook lists, a part behind a password', () => {
    const split = craftedZip(workbookEntries());
    split.writeUInt16LE(1, split.length - 22 + 4);
    expect(refused(split)).toBe(true);
    const folders = Array.from({ length: 10_001 }, (_, n) => ({ name: `d${n}/`, data: Buffer.alloc(0) }));
    expect(refused(craftedZip(folders))).toBe(true);
    expect(refused(withPart({ flags: 1 }))).toBe(true);
  });

  it('refuses a name with a backslash, a folder that holds bytes, a local method other than the index’s', () => {
    expect(refused(withPart({ name: 'xl\\other.xml' }))).toBe(true);
    expect(refused(withPart({ name: 'xl/media/' }))).toBe(true);
    expect(refused(withPart({ localMethod: 8 }))).toBe(true);
  });

  it('reads a part to the length and the CRC its index says, by a method it knows', async () => {
    expect(await problem(craftedZip(workbookEntries()))).toBeNull();
    const sheet = (part: Partial<CraftedEntry>) => craftedZip(workbookEntries().map((entry) => (entry.name === 'xl/worksheets/sheet1.xml' ? { ...entry, ...part } : entry)));
    expect(await problem(sheet({ crc: 1 }))).toBe('unreadable');
    expect(await problem(sheet({ method12: true }))).toBe('unreadable');
  });
});
