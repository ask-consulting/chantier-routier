import { describe, expect, it } from 'vitest';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { hostileWorkbooks } from '../../contract/infrastructure/zip-fixtures';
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
/** The index's place, and each of its entries: where it lies, its name, its local header's place. */
function centralOf(archive: Buffer) {
  const end = archive.length - 22;
  const offset = archive.readUInt32LE(end + 16);
  const entries: { at: number; length: number; name: string; local: number }[] = [];
  for (let at = offset, n = 0; n < archive.readUInt16LE(end + 10); n += 1) {
    const length = 46 + archive.readUInt16LE(at + 28) + archive.readUInt16LE(at + 30) + archive.readUInt16LE(at + 32);
    entries.push({ at, length, name: archive.toString('latin1', at + 46, at + 46 + archive.readUInt16LE(at + 28)), local: archive.readUInt32LE(at + 42) });
    at += length;
  }
  return { end, offset, entries };
}
/** Bytes put in at `at`, every place from it moved on. */
function insertedAt(archive: Buffer, at: number, bytes: Buffer): Buffer {
  const { end, offset, entries } = centralOf(archive);
  const out = Buffer.concat([archive.subarray(0, at), bytes, archive.subarray(at)]);
  const moved = (place: number) => (place >= at ? place + bytes.length : place);
  out.writeUInt32LE(moved(offset), moved(end) + 16);
  for (const entry of entries) out.writeUInt32LE(moved(entry.local), moved(entry.at) + 42);
  return out;
}
const changed = (archive: Buffer, change: (copy: Buffer) => void) => {
  const copy = Buffer.from(archive);
  change(copy);
  return copy;
};

describe('a Word document or a workbook opened in a bounded process (docs/29, PR 4b)', () => {
  const reader = new ProcessOfficeArchiveReader();

  it('reads a Word document’s text, paragraph by paragraph, its entities decoded', async () => {
    expect(await reader.documentText(docx(['Article 1 &amp; 2', 'Délai&#160;: 120 jours', 'Prix &#x2014; ferme']))).toEqual({ truncated: false, parts: ['Article 1 & 2\nDélai : 120 jours\nPrix — ferme'] });
  });

  it('cuts its text in parts between paragraphs, a paragraph too long cut itself, and cuts it at the parts a draft takes, never refused', async () => {
    const small = new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, partChars: 10, parts: 3 });
    expect(await small.documentText(docx(['abcd', 'efgh', 'ijklmnopqrstu']))).toEqual({ truncated: false, parts: ['abcd\nefgh', 'ijklmnopqr', 'stu'] });
    // Past the parts a draft takes: cut there, never refused.
    expect(await small.documentText(docx(['abcdefghij', 'abcdefghij', 'abcdefghij', 'abcdefghij']))).toEqual({ truncated: true, parts: ['abcdefghij', 'abcdefghij', 'abcdefghij'] });
    // A paragraph cut into more parts than that, the same.
    expect(await small.documentText(docx(['x'.repeat(45)]))).toEqual({ truncated: true, parts: ['x'.repeat(10), 'x'.repeat(10), 'x'.repeat(10)] });
  });

  it('stops a long document at the text bound, its line feeds counted, never refused for it', async () => {
    const bounded = new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, totalChars: 6 });
    expect(await bounded.documentText(docx(['abcd', 'efgh']))).toEqual({ truncated: true, parts: ['abcd\ne'] });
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

  it('bounds the text by as many characters as its parts may hold: a text cut at one bound is cut at the other', () => {
    expect(OFFICE_ARCHIVE_LIMITS.totalChars).toBe(OFFICE_ARCHIVE_LIMITS.parts * OFFICE_ARCHIVE_LIMITS.partChars);
  });

  it('refuses types not written as Office writes them, and relations that name a macro project', async () => {
    const spelled = TYPES.replace('application/xml', 'application/&#120;ml');
    expect(await reader.documentText(zip({ '[Content_Types].xml': spelled, 'word/document.xml': body(['x']) }))).toEqual({ failure: 'unreadableDocx' });
    const rels = (target: string) => `<?xml version="1.0"?><Relationships xmlns="r"><Relationship Id="rId9" Type="http://schemas.microsoft.com/office/2006/relationships/${target}" Target="a.bin"/></Relationships>`;
    expect(await reader.documentText(docx(['x'], { 'word/_rels/document.xml.rels': rels('vbaProject') }))).toEqual({ failure: 'unreadableDocx' });
    expect(await reader.documentText(docx(['x'], { 'word/_rels/document.xml.rels': rels('image') }))).toEqual({ truncated: false, parts: ['x'] });
    expect(await reader.workbookChecked(xlsx({ 'xl/_rels/workbook.xml.rels': rels('vbaProject') }))).toBe(false);
    expect(await reader.workbookChecked(xlsx({ 'xl/_rels/workbook.xml.rels': rels('image') }))).toBe(true);
  });

  it('reads each XML part as Office writes it, UTF-8 alone: the types and every relation, whatever their encoding says', async () => {
    const utf16 = (text: string, bom: boolean) => Buffer.concat([bom ? Buffer.from([0xff, 0xfe]) : Buffer.alloc(0), Buffer.from(text, 'utf16le')]);
    const raw = (parts: Record<string, Uint8Array>) => Buffer.from(zipSync(parts as Zippable));
    const document = strToU8(body(['x']));
    const enabled = TYPES.replace('application/xml', 'application/vnd.ms-word.document.macroEnabled.main+xml');
    const rels = (type: string, declaration = '<?xml version="1.0" encoding="UTF-8"?>') => `${declaration}<Relationships xmlns="r"><Relationship Id="rId9" Type="http://schemas.microsoft.com/office/2006/relationships/${type}" Target="a.bin"/></Relationships>`;
    // Sound: UTF-8, declared so or not.
    expect(await reader.documentText(raw({ '[Content_Types].xml': strToU8(TYPES), 'word/document.xml': document, 'word/_rels/document.xml.rels': strToU8(rels('image')) }))).toEqual({ truncated: false, parts: ['x'] });
    const refused = [
      // The types in UTF-16, with its BOM or without.
      raw({ '[Content_Types].xml': utf16(enabled, true), 'word/document.xml': document }),
      raw({ '[Content_Types].xml': utf16(enabled, false), 'word/document.xml': document }),
      // A relation in UTF-16.
      raw({ '[Content_Types].xml': strToU8(TYPES), 'word/document.xml': document, 'word/_rels/document.xml.rels': utf16(rels('vbaProject'), true) }),
      // A relation of another main part, and of the package.
      raw({ '[Content_Types].xml': strToU8(TYPES), 'word/document.xml': document, 'word/_rels/main.xml.rels': strToU8(rels('vbaProject')) }),
      raw({ '[Content_Types].xml': strToU8(TYPES), 'word/document.xml': document, '_rels/.rels': strToU8(rels('VBAPROJECT')) }),
      // A relation spelled by a character reference, or in an encoding that spells it otherwise.
      raw({ '[Content_Types].xml': strToU8(TYPES), 'word/document.xml': document, 'word/_rels/document.xml.rels': strToU8(rels('&#x76;baProject')) }),
      raw({ '[Content_Types].xml': strToU8(TYPES), 'word/document.xml': document, 'word/_rels/document.xml.rels': strToU8(rels('+AHY-baProject', '<?xml version="1.0" encoding="UTF-7"?>')) }),
      // A relation whose letter is no UTF-8 (an overlong form): never read as something else.
      raw({ '[Content_Types].xml': strToU8(TYPES), 'word/document.xml': document, 'word/_rels/document.xml.rels': Buffer.concat([Buffer.from(rels('').split('relationships/')[0] + 'relationships/'), Buffer.from([0xc1, 0xb6]), Buffer.from('baProject" Target="a.bin"/></Relationships>')]) }),
    ];
    for (const one of refused) {
      expect(await reader.documentText(one)).toEqual({ failure: 'unreadableDocx' });
    }
  });

  it('says a paragraph longer than the whole text bound was read in part', async () => {
    const small = new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, partChars: 10, totalChars: 10 });
    expect(await small.documentText(docx(['a'.repeat(10)]))).toEqual({ truncated: false, parts: ['a'.repeat(10)] });
    expect(await small.documentText(docx(['a'.repeat(15)]))).toEqual({ truncated: true, parts: ['a'.repeat(10)] });
  });

  it('refuses a relation to a target outside the file, but a link; a part that is no XML; more relations parts than a package holds', async () => {
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
    const rels = (attributes: string) => `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="r"><Relationship Id="rId1" ${attributes}/></Relationships>`;
    const with_ = (relations: string) => docx(['x'], { 'word/_rels/document.xml.rels': relations });
    expect(await reader.documentText(with_(rels(`Type="${R}hyperlink" Target="https://example.org" TargetMode="External"`)))).toEqual({ truncated: false, parts: ['x'] });
    expect(await reader.documentText(with_(rels(`Type="${R}image" Target="media/a.png"`)))).toEqual({ truncated: false, parts: ['x'] });
    const refused = [
      rels(`Type="${R}attachedTemplate" Target="https://example.org/a.dotm" TargetMode="External"`),
      rels(`Type="${R}oleObject" Target="file:///a.bin" TargetMode='External'`),
      // Its mode spelled by a reference, or a link written inside another attribute's value.
      rels(`Type="${R}attachedTemplate" Target="https://example.org/a.dotm" TargetMode="&#69;xternal"`),
      rels(`Note="Type=&quot;${R}hyperlink&quot;" Type="${R}attachedTemplate" Target="https://example.org/a.dotm" TargetMode="External"`),
      rels(`Type="${R}attachedTemplate" Target="https://example.org/a.dotm" TargetMode="External" Note="a&quot; Type=&quot;${R}hyperlink"`),
      // Not XML at all, as UTF-7 writes it without saying so.
      '+ADw-Relationships xmlns=+ACI-r+ACI-+AD4-+ADw-/Relationships+AD4-',
    ];
    for (const one of refused) {
      expect(await reader.documentText(with_(one))).toEqual({ failure: 'unreadableDocx' });
    }
    const S = 'http://purl.oclc.org/ooxml/officeDocument/relationships/';
    // A link, Strict as Transitional.
    expect(await reader.documentText(with_(rels(`Type="${S}hyperlink" Target="https://example.org" TargetMode="External"`)))).toEqual({ truncated: false, parts: ['x'] });
    const outside = `Type="${R}attachedTemplate" Target="https://example.org/a.dotm"`;
    const alsoRefused = [
      // A value holding `>`, before the mode or in the id.
      rels(`Type="${R}attachedTemplate" Target="https://example.org/a.dotm?a>b" TargetMode="External"`),
      rels(`Id="r>1" ${outside} TargetMode="External"`).replace('Id="rId1" ', ''),
      // The element with a prefix.
      rels(`${outside} TargetMode="External"`).replace('<Relationship ', '<pr:Relationship xmlns:pr="http://schemas.openxmlformats.org/package/2006/relationships" '),
      // An attribute named outside ASCII, its value spelling another type.
      rels(`${outside} TargetMode="External" é="x Type='${R}hyperlink'"`),
      // The mode after a tab written as a reference, or another than Internal.
      rels(`${outside} TargetMode="&#x9;External"`),
      rels(`${outside} TargetMode=" Internal "`),
      rels(`Type=" ${R}hyperlink" Target="https://example.org/a.dotm" TargetMode="External"`),
      rels(`${outside} TargetMode="Elsewhere"`),
      // A type that only ends as a link's does.
      rels(`Type="https://example.org/relationships/hyperlink" Target="https://example.org/a.dotm" TargetMode="External"`),
      // An attribute written twice, or a value never closed.
      rels(`${outside} TargetMode="Internal" TargetMode="External"`),
      `<Relationships xmlns="r"><Relationship Id="rId1" Type="${R}image" Target="a.png/></Relationships>`,
    ];
    for (const one of alsoRefused) {
      expect(await reader.documentText(with_(one))).toEqual({ failure: 'unreadableDocx' });
    }
    // Inside, and its target a part of the file; a link from a footer, or from a sheet.
    expect(await reader.documentText(with_(rels(`Type="${R}image" Target="/word/media/a.png" TargetMode="Internal"`)))).toEqual({ truncated: false, parts: ['x'] });
    const link = rels(`Type="${R}hyperlink" Target="https://example.org" TargetMode="External"`);
    expect(await reader.documentText(docx(['x'], { 'word/_rels/footer1.xml.rels': link }))).toEqual({ truncated: false, parts: ['x'] });
    const strict = [
      // A mode spelled otherwise than Office does, or empty.
      rels(`Type="${R}image" Target="media/a.png" TargetMode="internal"`),
      rels(`Type="${R}image" Target="media/a.png" TargetMode=""`),
      // An attribute of another namespace.
      rels(`Type="${R}image" Target="media/a.png" x:TargetMode="External"`),
      // Inside, but an address, a share or a path from the root of a host.
      rels(`Type="${R}image" Target="https://example.org/a.png"`),
      rels(`Type="${R}image" Target="file:///c:/a.png" TargetMode="Internal"`),
      rels(`Type="${R}image" Target="\\\\host\\a.png"`),
      rels(`Type="${R}image" Target="//host/a.png"`),
    ];
    for (const one of strict) {
      expect(await reader.documentText(with_(one)), one).toEqual({ failure: 'unreadableDocx' });
    }
    // A link from the settings, which name a template by its relation, or from any part with no text.
    expect(await reader.documentText(docx(['x'], { 'word/_rels/settings.xml.rels': link }))).toEqual({ failure: 'unreadableDocx' });
    expect(await reader.documentText(docx(['x'], { '_rels/.rels': link }))).toEqual({ failure: 'unreadableDocx' });
    const many = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`word/_rels/p${i}.xml.rels`, '<Relationships xmlns="r"/>']));
    expect(await reader.documentText(docx(['x'], many(OFFICE_ARCHIVE_LIMITS.relations)))).toEqual({ truncated: false, parts: ['x'] });
    expect(await reader.documentText(docx(['x'], many(OFFICE_ARCHIVE_LIMITS.relations + 1)))).toEqual({ failure: 'unreadableDocx' });
  });

  it('refuses a DOCTYPE or an entity, and any entity but the five and numeric ones', async () => {
    const declared = '<?xml version="1.0"?><!DOCTYPE w [<!ENTITY x "y">]><w:document xmlns:w="w"><w:body><w:p><w:r><w:t>&x;</w:t></w:r></w:p></w:body></w:document>';
    expect(await reader.documentText(zip({ '[Content_Types].xml': TYPES, 'word/document.xml': declared }))).toEqual({ failure: 'unreadableDocx' });
    expect(await reader.documentText(docx(['x'], { '[Content_Types].xml': `<!DOCTYPE t>${TYPES}` }))).toEqual({ failure: 'unreadableDocx' });
    for (const text of ['&nbsp;', 'a & b', '&#0;', '&#xD800;', '&#x110000;']) {
      expect(await reader.documentText(docx([text]))).toEqual({ failure: 'unreadableDocx' });
    }
  });

  it('refuses an archive laid out otherwise than its index says: a part it does not list, bytes between, two over one', async () => {
    const workbook = xlsx({ 'xl/hidden.xml': '<x/>' });
    const hidden = centralOf(workbook).entries.find((entry) => entry.name === 'xl/hidden.xml')!;
    const unlisted = Buffer.concat([workbook.subarray(0, hidden.at), workbook.subarray(hidden.at + hidden.length)]);
    const end = unlisted.length - 22;
    unlisted.writeUInt16LE(unlisted.readUInt16LE(end + 8) - 1, end + 8);
    unlisted.writeUInt16LE(unlisted.readUInt16LE(end + 10) - 1, end + 10);
    unlisted.writeUInt32LE(unlisted.readUInt32LE(end + 12) - hidden.length, end + 12);
    expect(await reader.workbookChecked(unlisted)).toBe(false);
    expect(await reader.workbookChecked(insertedAt(workbook, centralOf(workbook).offset, Buffer.alloc(10)))).toBe(false);
    const [first, second] = centralOf(workbook).entries;
    expect(await reader.workbookChecked(changed(workbook, (copy) => copy.writeUInt32LE(first!.local, second!.at + 42)))).toBe(false);
  });

  it('takes a schedule with a link in a cell or in a text box, and refuses one from the workbook itself', async () => {
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
    const link = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="r"><Relationship Id="rId1" Type="${R}hyperlink" Target="https://example.org" TargetMode="External"/></Relationships>`;
    expect(await reader.workbookChecked(xlsx({ 'xl/worksheets/_rels/sheet1.xml.rels': link }))).toBe(true);
    expect(await reader.workbookChecked(xlsx({ 'xl/drawings/_rels/drawing1.xml.rels': link }))).toBe(true);
    expect(await reader.workbookChecked(xlsx({ 'xl/_rels/workbook.xml.rels': link }))).toBe(false);
  });

  it.each(Object.entries(hostileWorkbooks()))('checks a workbook with %s as its index lays it out, and only so', async (_case, { bytes, laidOut }) => {
    expect(await reader.workbookChecked(Buffer.from(bytes))).toBe(laidOut);
  });

  it('takes a descriptor after a part’s data, signed or not, when it says what the index says', async () => {
    const whole = docx(['Article 1']);
    const { central, local } = headersOf(whole, 'word/document.xml');
    const dataEnd = local + 30 + whole.readUInt16LE(local + 26) + whole.readUInt16LE(local + 28) + whole.readUInt32LE(central + 20);
    const described = (signed: boolean, crc = whole.readUInt32LE(central + 16)) => {
      const descriptor = Buffer.alloc(12);
      descriptor.writeUInt32LE(crc, 0);
      descriptor.writeUInt32LE(whole.readUInt32LE(central + 20), 4);
      descriptor.writeUInt32LE(whole.readUInt32LE(central + 24), 8);
      const flagged = changed(whole, (copy) => {
        copy.writeUInt16LE(copy.readUInt16LE(local + 6) | 8, local + 6);
        copy.writeUInt16LE(copy.readUInt16LE(central + 8) | 8, central + 8);
      });
      return insertedAt(flagged, dataEnd, signed ? Buffer.concat([Buffer.from([0x50, 0x4b, 0x07, 0x08]), descriptor]) : descriptor);
    };
    expect(await reader.documentText(described(true))).toEqual({ truncated: false, parts: ['Article 1'] });
    expect(await reader.documentText(described(false))).toEqual({ truncated: false, parts: ['Article 1'] });
    expect(await reader.documentText(described(true, 1))).toEqual({ failure: 'unreadableDocx' });
  });

  it('passes over an empty folder, as zip -r writes one, and refuses a folder that holds bytes', async () => {
    const withFolders = (folder: Uint8Array, level: 0 | 6) =>
      Buffer.from(zipSync({ 'word/': [folder, { level }], '[Content_Types].xml': strToU8(TYPES), 'word/document.xml': strToU8(body(['Article 1'])) }));
    expect(await reader.documentText(withFolders(new Uint8Array(0), 0))).toEqual({ truncated: false, parts: ['Article 1'] });
    expect(await reader.documentText(withFolders(strToU8('x'), 0))).toEqual({ failure: 'unreadableDocx' });
  });

  it('reads a document of tags left open in a linear time: no class runs past a tag', async () => {
    // Words drawn at random: the part keeps within its ratio.
    let seed = 7;
    const letter = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), String.fromCharCode(97 + (seed % 26)));
    let open = '';
    for (let n = 0; n < 120_000; n += 1) {
      const word = Array.from({ length: 6 }, letter).join('');
      open += n % 2 === 0 ? `<w:t ${word}` : `<w:tab ${word}`;
    }
    const hostile = zip({ '[Content_Types].xml': TYPES, 'word/document.xml': `<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${open}<w:p><w:r><w:t>fin</w:t></w:r></w:p></w:body></w:document>` });
    const started = Date.now();
    expect(await reader.documentText(hostile)).toEqual({ truncated: false, parts: ['fin'] });
    // The text is taken by one regular expression in the child, where no step
    // can be counted: a clock, then, but a loose one — on a document long
    // enough that a quadratic read (some 10^10 steps on these 120 000 tags) takes
    // ten seconds and more, and a linear one a few milliseconds.
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('cleans the text it gives back: no control character but tab and new line, no mark that turns it around, no NUL', async () => {
    expect(await reader.documentText(docx(['a&#x202E;b&#1;c&#x2066;d&#x200F;e&#13;f']))).toEqual({ truncated: false, parts: ['abcdef'] });
    expect(await reader.documentText(docx(['a\tb']))).toEqual({ truncated: false, parts: ['a\tb'] });
    expect(await reader.documentText(docx([`a${String.fromCodePoint(0)}b`]))).toEqual({ failure: 'unreadableDocx' });
  });

  it('reads a name in UTF-8 when its bit 11 says so: the same name in two cases is one name', async () => {
    expect(await reader.documentText(docx(['Article 1'], { 'word/é.xml': '<x/>' }))).toEqual({ truncated: false, parts: ['Article 1'] });
    expect(await reader.documentText(docx(['Article 1'], { 'word/É.xml': '<x/>', 'word/é.xml': '<x/>' }))).toEqual({ failure: 'unreadableDocx' });
  });

  it('refuses an index that names a part twice, a part with a backslash, or a folder entry that is not one', async () => {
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
    // Encrypted, said by both headers alike.
    const encrypted = changed(whole, (copy) => {
      copy.writeUInt16LE(copy.readUInt16LE(central + 8) | 1, central + 8);
      copy.writeUInt16LE(copy.readUInt16LE(local + 6) | 1, local + 6);
    });
    expect(await reader.documentText(encrypted)).toEqual({ failure: 'unreadableDocx' });
    // A descriptor said by the local header only.
    const described = changed(whole, (copy) => {
      copy.writeUInt16LE(copy.readUInt16LE(local + 6) | 8, local + 6);
      copy.writeUInt32LE(0, local + 14);
      copy.writeUInt32LE(0, local + 18);
      copy.writeUInt32LE(0, local + 22);
    });
    expect(await reader.documentText(described)).toEqual({ failure: 'unreadableDocx' });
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
    expect(await loose.documentText(spaces)).toEqual({ truncated: false, parts: ['x'] });
  });
}, 60_000);
