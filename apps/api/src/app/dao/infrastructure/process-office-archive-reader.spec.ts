import { describe, expect, it } from 'vitest';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { OFFICE_ARCHIVE_LIMITS } from '../domain/office-archive.port';
import { ProcessOfficeArchiveReader } from './process-office-archive-reader';

/** Office archives made up here, part by part: no real tender. */
const TYPES = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>';
const body = (paragraphs: string[]) =>
  `<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${paragraphs.map((text) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`;
const zip = (parts: Record<string, string>) => Buffer.from(zipSync(Object.fromEntries(Object.entries(parts).map(([name, text]) => [name, strToU8(text)])) as Zippable));
const docx = (paragraphs: string[], more: Record<string, string> = {}) => zip({ '[Content_Types].xml': TYPES, 'word/document.xml': body(paragraphs), ...more });
const xlsx = (more: Record<string, string> = {}) => zip({ '[Content_Types].xml': TYPES, 'xl/workbook.xml': '<workbook/>', ...more });

/** Where an entry's headers lie: its central one, then its local one. */
function headersOf(archive: Buffer, name: string): { central: number; local: number } {
  const central = archive.indexOf(Buffer.concat([Buffer.from([0x50, 0x4b, 0x01, 0x02])]), 0);
  for (let at = central; at >= 0 && at < archive.length; at = archive.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), at + 4)) {
    const length = archive.readUInt16LE(at + 28);
    if (archive.toString('latin1', at + 46, at + 46 + length) === name) {
      return { central: at, local: archive.readUInt32LE(at + 42) };
    }
  }
  throw new Error(`No entry ${name}`);
}
const changed = (archive: Buffer, change: (copy: Buffer) => void) => {
  const copy = Buffer.from(archive);
  change(copy);
  return copy;
};

describe('a Word document or a workbook opened in a bounded process (docs/29, PR 4b)', () => {
  const reader = new ProcessOfficeArchiveReader();

  it('reads a Word document’s text, paragraph by paragraph, its entities decoded', async () => {
    expect(await reader.documentText(docx(['Article 1 &amp; 2', 'Délai&#160;: 120 jours', 'Prix &#x2014; ferme']))).toEqual({ parts: ['Article 1 & 2\nDélai : 120 jours\nPrix — ferme'] });
  });

  it('cuts its text in parts between paragraphs, a paragraph too long cut itself, and refuses more parts than a draft takes', async () => {
    const small = new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, partChars: 10, parts: 3 });
    expect(await small.documentText(docx(['abcd', 'efgh', 'ijklmnopqrstu']))).toEqual({ parts: ['abcd\nefgh', 'ijklmnopqr', 'stu'] });
    expect(await small.documentText(docx(['abcdefghij', 'abcdefghij', 'abcdefghij', 'abcdefghij']))).toEqual({ failure: 'tooManyPages' });
  });

  it('checks a workbook before the import’s reader opens it, and never takes one for the other', async () => {
    expect(await reader.workbookChecked(xlsx())).toBe(true);
    expect(await reader.workbookChecked(docx(['x']))).toBe(false);
    expect(await reader.documentText(xlsx())).toEqual({ failure: 'unreadableDocx' });
    expect(await reader.documentText(zip({ '[Content_Types].xml': TYPES, 'word/document.xml': body(['x']), 'xl/workbook.xml': '<workbook/>' }))).toEqual({ failure: 'unreadableDocx' });
    expect(await reader.documentText(Buffer.from('not a zip'))).toEqual({ failure: 'unreadableDocx' });
  });

  it('refuses macros, by their part or by their type, in a Word document or a workbook', async () => {
    const macroType = TYPES.replace('</Types>', '<Override PartName="/x" ContentType="application/vnd.ms-office.vbaProject"/></Types>');
    const enabled = TYPES.replace('</Types>', '<Override PartName="/word/document.xml" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/></Types>');
    for (const archive of [docx(['x'], { 'word/VBAPROJECT.BIN': 'x' }), docx(['x'], { 'custom/vbaData.xml': '<x/>' }), docx(['x'], { '[Content_Types].xml': enabled })]) {
      expect(await reader.documentText(archive)).toEqual({ failure: 'unreadableDocx' });
    }
    expect(await reader.workbookChecked(xlsx({ 'xl/media/vbaProject.bin': 'x' }))).toBe(false);
    expect(await reader.workbookChecked(xlsx({ '[Content_Types].xml': macroType }))).toBe(false);
  });

  it('refuses a DOCTYPE or an entity, and any entity but the five and numeric ones', async () => {
    const declared = '<?xml version="1.0"?><!DOCTYPE w [<!ENTITY x "y">]><w:document xmlns:w="w"><w:body><w:p><w:r><w:t>&x;</w:t></w:r></w:p></w:body></w:document>';
    expect(await reader.documentText(zip({ '[Content_Types].xml': TYPES, 'word/document.xml': declared }))).toEqual({ failure: 'unreadableDocx' });
    expect(await reader.documentText(docx(['x'], { '[Content_Types].xml': `<!DOCTYPE t>${TYPES}` }))).toEqual({ failure: 'unreadableDocx' });
    for (const text of ['&nbsp;', 'a & b', '&#0;', '&#xD800;', '&#x110000;']) {
      expect(await reader.documentText(docx([text]))).toEqual({ failure: 'unreadableDocx' });
    }
  });

  it('refuses an index that names a part twice, a part with a backslash, or one that ends as a folder', async () => {
    // Twice, its case aside: a part never opened.
    expect(await reader.documentText(docx(['x'], { 'word/media/a.xml': 'y', 'word/media/A.xml': 'y' }))).toEqual({ failure: 'unreadableDocx' });
    expect(await reader.documentText(docx(['x'], { 'word\\other.xml': 'y' }))).toEqual({ failure: 'unreadableDocx' });
    expect(await reader.documentText(docx(['x'], { 'word/media/': '' }))).toEqual({ failure: 'unreadableDocx' });
  });

  it('refuses a local header that says another name, method or size than the index, and takes one whose sizes follow the data', async () => {
    const whole = docx(['Article 1']);
    const { central, local } = headersOf(whole, 'word/document.xml');
    expect(await reader.documentText(changed(whole, (copy) => copy.write('W', local + 30, 'latin1')))).toEqual({ failure: 'unreadableDocx' });
    expect(await reader.documentText(changed(whole, (copy) => copy.writeUInt16LE(0, local + 8)))).toEqual({ failure: 'unreadableDocx' });
    expect(await reader.documentText(changed(whole, (copy) => copy.writeUInt32LE(copy.readUInt32LE(local + 22) + 1, local + 22)))).toEqual({ failure: 'unreadableDocx' });
    // Encrypted, said by the index.
    expect(await reader.documentText(changed(whole, (copy) => copy.writeUInt16LE(copy.readUInt16LE(central + 8) | 1, central + 8)))).toEqual({ failure: 'unreadableDocx' });
    // A data descriptor: the local header says nothing of the sizes, the index says them.
    const described = changed(whole, (copy) => {
      copy.writeUInt16LE(copy.readUInt16LE(local + 6) | 8, local + 6);
      copy.writeUInt32LE(0, local + 14);
      copy.writeUInt32LE(0, local + 18);
      copy.writeUInt32LE(0, local + 22);
    });
    expect(await reader.documentText(described)).toEqual({ parts: ['Article 1'] });
  });

  it('refuses a part that inflates past what its index says, or whose CRC is not its own', async () => {
    const whole = docx(['Article 1']);
    const { central, local } = headersOf(whole, 'word/document.xml');
    const smaller = (copy: Buffer) => {
      const size = copy.readUInt32LE(central + 24) - 10;
      copy.writeUInt32LE(size, central + 24);
      copy.writeUInt32LE(size, local + 22);
    };
    expect(await reader.documentText(changed(whole, smaller))).toEqual({ failure: 'unreadableDocx' });
    const crc = (copy: Buffer) => {
      copy.writeUInt32LE(copy.readUInt32LE(central + 16) ^ 1, central + 16);
      copy.writeUInt32LE(copy.readUInt32LE(local + 14) ^ 1, local + 14);
    };
    expect(await reader.documentText(changed(whole, crc))).toEqual({ failure: 'unreadableDocx' });
  });

  it('refuses a part that inflates past its bound or its ratio — the bounds, and nothing else, refuse it', async () => {
    // Padded between the tags: no text, only bytes to inflate.
    const spaces = zip({ '[Content_Types].xml': TYPES, 'word/document.xml': body(['x']).replace('<w:body>', `<w:body>${' '.repeat(17 * 1024 * 1024)}`) });
    expect(spaces.length).toBeLessThan(1024 * 1024);
    expect(await reader.documentText(spaces)).toEqual({ failure: 'unreadableDocx' });
    // Its ratio let through, the size bound alone refuses it.
    expect(await new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, ratio: 100_000 }).documentText(spaces)).toEqual({ failure: 'unreadableDocx' });
    const loose = new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, documentBytes: 64 * 1024 * 1024, ratio: 100_000, memoryMb: 1024, heapMb: 512 });
    expect(await loose.documentText(spaces)).toEqual({ parts: ['x'] });
  });
}, 60_000);
