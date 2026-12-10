import { describe, expect, it } from 'vitest';
import { compoundFile, textDocument, TEXT_FIB, wordDocument } from '../domain/cfb-fixtures';
import { OFFICE_ARCHIVE_LIMITS } from '../domain/office-archive.port';
import { ProcessOfficeArchiveReader } from './process-office-archive-reader';

/** Word 97-2003 documents written byte by byte as MS-DOC lays them out: no real tender. */
const UNREADABLE = { failure: 'unreadableDoc' };

describe('a Word 97-2003 document’s text read in a bounded process (docs/29, PR 4c)', () => {
  const reader = new ProcessOfficeArchiveReader();

  it('reads its pieces in order, Windows-1252 or UTF-16, paragraph by paragraph', async () => {
    const bytes = textDocument([{ text: 'Article 1 \x93lot\x94\r', compressed: true }, { text: 'Délai : 120 jours — ع\r' }, { text: 'Prix\x07ferme\x0bHT\x0cAnnexe', compressed: true }]);
    expect(await reader.legacyDocumentText(bytes)).toEqual({ truncated: false, parts: ['Article 1 “lot”\nDélai : 120 jours — ع\nPrix\tferme HT\nAnnexe'] });
  });

  it('keeps a field’s result and leaves out its code, nested or not', async () => {
    const bytes = textDocument([{ text: 'Voir \x13 REF a \x13 PAGE \x14 2 \x15\x14page 3\x15, \x13 SEQ \x15fin\r', compressed: true }]);
    expect(await reader.legacyDocumentText(bytes)).toEqual({ truncated: false, parts: ['Voir page 3, fin'] });
  });

  it('reads the main text only, and past a property record before the piece table', async () => {
    const prefix = Buffer.from([0x01, 0x02, 0x00, 0xaa, 0xbb]);
    expect(await reader.legacyDocumentText(textDocument([{ text: 'Corps\rNote', compressed: true }], { ccpText: 6, clxPrefix: prefix }))).toEqual({ truncated: false, parts: ['Corps'] });
  });

  it('cuts its text in parts, and at the parts a draft takes: cut, never refused', async () => {
    const small = new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, partChars: 10, parts: 3 });
    expect(await small.legacyDocumentText(textDocument([{ text: 'abcd\refgh\rijklmnopqrstu', compressed: true }]))).toEqual({ truncated: false, parts: ['abcd\nefgh', 'ijklmnopqr', 'stu'] });
    expect(await small.legacyDocumentText(textDocument([{ text: 'abcdefghij\r'.repeat(4), compressed: true }]))).toEqual({ truncated: true, parts: ['abcdefghij', 'abcdefghij', 'abcdefghij'] });
  });

  it('stops at the text bound, its parts cut there', async () => {
    const bounded = new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, totalChars: 6 });
    expect(await bounded.legacyDocumentText(textDocument([{ text: 'abcd\refgh', compressed: true }]))).toEqual({ truncated: true, parts: ['abcd\ne'] });
    // Empty paragraphs past the bound add nothing, never a part too many.
    const few = new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, totalChars: 6, partChars: 10, parts: 1 });
    expect(await few.legacyDocumentText(textDocument([{ text: 'abcdef' + '\r'.repeat(100), compressed: true }]))).toEqual({ truncated: true, parts: ['abcdef'] });
  });

  it('refuses pieces that read the same bytes past what the stream holds', async () => {
    const piece = { text: 'x'.repeat(2000), compressed: true };
    expect(await reader.legacyDocumentText(textDocument([piece, piece, piece], { sameBytes: true }))).toEqual(UNREADABLE);
    expect(await reader.legacyDocumentText(textDocument([piece], { sameBytes: true }))).toEqual({ truncated: false, parts: ['x'.repeat(2000)] });
  });

  it('stops at the end of the paragraph that reached the text bound: the paragraphs after it, empty or not, never read', async () => {
    const bounded = new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, totalChars: 10, partChars: 100 });
    // In the same piece, past the bound: empty paragraphs, then fields past the nesting bound — refused were they read.
    const past = '\r'.repeat(1_000) + '\x13'.repeat(65);
    expect(await bounded.legacyDocumentText(textDocument([{ text: 'abcdefghij\r' + past, compressed: true }]))).toEqual({ truncated: true, parts: ['abcdefghij'] });
    // The same text with no bound reached: read through, and refused there.
    const wide = new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, partChars: 100 });
    expect(await wide.legacyDocumentText(textDocument([{ text: 'abcdefghij\r' + past, compressed: true }]))).toEqual({ failure: 'unreadableDoc' });
  });

  it('reads no further than the text bound: what lies past it, even a piece that would be refused, is not read', async () => {
    const bounded = new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, totalChars: 6 });
    // A second piece at an odd place: refused were it read.
    const odd = (_word: Buffer, table: Buffer) => table.writeUInt32LE(0x40000000 | (2 * 0x400 + 1), 5 + 12 + 8 + 2);
    expect(await bounded.legacyDocumentText(textDocument([{ text: 'abcdefgh', compressed: true }, { text: 'zz', compressed: true }], { edit: odd }))).toEqual({ truncated: true, parts: ['abcdef'] });
    // The parts a draft takes reached: the next piece, refused were it read, is not.
    const one = new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, partChars: 10, parts: 1 });
    expect(await one.legacyDocumentText(textDocument([{ text: 'abcdefghij\rklmnopqrst\r', compressed: true }, { text: 'zz', compressed: true }], { edit: odd }))).toEqual({ truncated: true, parts: ['abcdefghij'] });
    // A paragraph with no end, then fields past the nesting bound: cut a part at a time, the fields never reached.
    const tight = new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, totalChars: 10, partChars: 10 });
    expect(await tight.legacyDocumentText(textDocument([{ text: 'x'.repeat(20) + '\x13'.repeat(65), compressed: true }]))).toEqual({ truncated: true, parts: ['x'.repeat(10)] });
  });

  it('takes control characters out before they count: a text of them is no part', async () => {
    const small = new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, partChars: 10 });
    expect(await small.legacyDocumentText(textDocument([{ text: '\x01'.repeat(20) + 'abc\x7f', compressed: true }]))).toEqual({ truncated: false, parts: ['abc'] });
  });

  it('cleans the text it gives back, as every reading process’s', async () => {
    expect(await reader.legacyDocumentText(textDocument([{ text: 'a\u202eb\u0001c' }]))).toEqual({ truncated: false, parts: ['abc'] });
  });

  it('refuses what is not a Word document, and a piece table out of its stream or out of order', async () => {
    const at = (offset: number, value: number) => (word: Buffer) => word.writeUInt32LE(value, offset);
    const cases: Buffer[] = [
      Buffer.from('not a compound file'),
      compoundFile([{ name: 'Other', data: Buffer.alloc(4096) }]),
      wordDocument(),
      textDocument([{ text: 'abc', compressed: true }], { edit: at(TEXT_FIB.fcClx, 4090) }),
      textDocument([{ text: 'abc', compressed: true }], { edit: (_word, table) => (table[0] = 0x03) }),
      textDocument([{ text: 'abc', compressed: true }], { edit: at(TEXT_FIB.lcbClx, 0) }),
      textDocument([{ text: 'abc', compressed: true }], { ccpText: 4 }),
      textDocument([{ text: 'abc', compressed: true }], { edit: (_word, table) => table.writeUInt32LE(1, 5) }),
      textDocument([{ text: 'abc', compressed: true }], { edit: (_word, table) => table.writeUInt32LE(0x40000000 | (2 * 4095), 5 + 8 + 2) }),
      textDocument([{ text: 'abc' }], { edit: (_word, table) => table.writeUInt32LE(4095, 5 + 8 + 2) }),
      textDocument([{ text: 'abc', compressed: true }], { edit: (_word, table) => table.writeUInt32LE(0x40000000 | (2 * 0x400 + 1), 5 + 8 + 2) }),
      textDocument([{ text: 'abc', compressed: true }], { edit: at(TEXT_FIB.cbRgFcLcb, 33) }),
      textDocument([{ text: 'abc', compressed: true }], { edit: (word) => word.writeUInt16LE(3, TEXT_FIB.cslw) }),
      textDocument([{ text: 'abc', compressed: true }], { edit: (word) => word.writeUInt16LE(0xffff, TEXT_FIB.csw) }),
      // Fewer longs than the main text's length needs: what lies there is something else.
      textDocument([{ text: 'x'.repeat(100), compressed: true }], { cslw: 3 }),
      // A CLX longer than its piece table, or a piece that goes back.
      textDocument([{ text: 'abc', compressed: true }], { edit: (word) => word.writeUInt32LE(5 + 8 + 8 + 1, TEXT_FIB.lcbClx) }),
      textDocument([{ text: '', compressed: true }, { text: 'abcd', compressed: true }]),
    ];
    for (const bytes of cases) {
      expect(await reader.legacyDocumentText(bytes)).toEqual(UNREADABLE);
    }
  });

  it('refuses more pieces than its bound, and more nested fields than its bound', async () => {
    const few = new ProcessOfficeArchiveReader({ ...OFFICE_ARCHIVE_LIMITS, pieces: 2 });
    expect(await few.legacyDocumentText(textDocument([{ text: 'a', compressed: true }, { text: 'b', compressed: true }]))).toEqual({ truncated: false, parts: ['ab'] });
    expect(await few.legacyDocumentText(textDocument(['a', 'b', 'c'].map((text) => ({ text, compressed: true }))))).toEqual(UNREADABLE);
    expect(await reader.legacyDocumentText(textDocument([{ text: '\x13'.repeat(64) + 'x', compressed: true }]))).toEqual({ truncated: false, parts: [] });
    expect(await reader.legacyDocumentText(textDocument([{ text: '\x13'.repeat(65) + 'x', compressed: true }]))).toEqual(UNREADABLE);
  });
}, 60_000);
