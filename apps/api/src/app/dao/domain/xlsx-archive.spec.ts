import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { isWorkbookArchive } from './xlsx-archive';

/** A workbook as Excel writes one, as far as the upload looks: its parts, and a sheet. */
const xlsx = () =>
  Buffer.from(zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'xl/workbook.xml': strToU8('<workbook/>'), 'xl/worksheets/sheet1.xml': strToU8('<worksheet/>') }));

describe('a workbook told by its zip’s own index (docs/29)', () => {
  it('takes a workbook', () => {
    expect(isWorkbookArchive(xlsx())).toBe(true);
  });

  it('refuses another archive named .xlsx, a zip’s first bytes alone, and a truncated workbook', () => {
    expect(isWorkbookArchive(Buffer.from(zipSync({ 'readme.txt': strToU8('x'), 'xl/workbook.xml': strToU8('<workbook/>') })))).toBe(false);
    expect(isWorkbookArchive(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40)]))).toBe(false);
    const whole = xlsx();
    expect(isWorkbookArchive(whole.subarray(0, whole.length - 30))).toBe(false);
    expect(isWorkbookArchive(Buffer.alloc(3))).toBe(false);
  });

  it('refuses an index that points outside the file', () => {
    const whole = xlsx();
    const end = whole.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    whole.writeUInt32LE(whole.length + 100, end + 16);
    expect(isWorkbookArchive(whole)).toBe(false);
  });

  it('refuses an index that lists more entries than a workbook has', () => {
    const whole = xlsx();
    whole.writeUInt16LE(10_001, whole.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) + 10);
    expect(isWorkbookArchive(whole)).toBe(false);
  });
});
