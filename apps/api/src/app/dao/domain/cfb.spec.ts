import { describe, expect, it } from 'vitest';
import { compoundFile, sectorAt, wordDocument, wordStream } from './cfb-fixtures';
import { isWordDocument, Refused, wordDocumentOf } from './cfb.cjs';

/** Files made up here, of a .doc's shape: no real tender. Sector 0 is the FAT, sector 1 the directory. */
const DIRECTORY = sectorAt(1);
const entry = (index: number) => DIRECTORY + 128 * index;
const changed = (file: Buffer, change: (copy: Buffer) => void) => {
  const copy = Buffer.from(file);
  change(copy);
  return copy;
};
const refusal = (file: Buffer, options?: { entries?: number }): string => {
  try {
    wordDocumentOf(file, options);
  } catch (error) {
    return error instanceof Refused ? error.reason : `not refused: ${String(error)}`;
  }
  return 'read';
};

describe('a Word 97-2003 document (.doc), by its Compound File (docs/29, PR 4c)', () => {
  it('reads its document stream and the table stream its FIB names, in sectors or in the mini stream', () => {
    const doc = wordDocument();
    expect(isWordDocument(doc)).toBe(true);
    const { word, table } = wordDocumentOf(doc);
    expect([word.readUInt16LE(0), word.length, table.length]).toEqual([0xa5ec, 4096, 4096]);
    expect(wordDocumentOf(wordDocument({ flags: 0, table: Buffer.from('a small table') })).table.toString()).toBe('a small table');
    // Only what is asked is copied: the API reads the FIB's base.
    expect(wordDocumentOf(doc, { limit: 32 }).word.length).toBe(32);
  });

  it('takes a document that embeds another: its own streams are the root’s', () => {
    const embedded = wordDocument({ more: [{ name: 'ObjectPool', children: [{ name: 'WordDocument', data: wordStream(0x0100) }] }] });
    expect(refusal(embedded)).toBe('read');
  });

  it('refuses a Compound File that holds no Word document: a workbook, a message, a Word document only embedded', () => {
    const workbook = compoundFile([{ name: 'Workbook', data: Buffer.alloc(4096) }]);
    const message = compoundFile([{ name: '__properties_version1.0', data: Buffer.alloc(64) }, { name: '__substg1.0_0037001F', data: Buffer.from('Objet', 'utf16le') }]);
    const nested = compoundFile([{ name: 'ObjectPool', children: [{ name: 'WordDocument', data: wordStream() }, { name: '1Table', data: Buffer.alloc(64) }] }]);
    for (const file of [workbook, message, nested]) {
      expect(isWordDocument(file)).toBe(false);
      expect(refusal(file)).toBe('unreadable');
    }
    expect(refusal(compoundFile([{ name: 'WordDocument', data: Buffer.alloc(4096) }, { name: '0Table', data: Buffer.alloc(64) }]))).toBe('unreadable');
    expect(refusal(compoundFile([{ name: 'WordDocument', data: wordStream() }, { name: '0Table', data: Buffer.alloc(64) }]))).toBe('unreadable');
  });

  it('refuses macros, wherever they are kept', () => {
    expect(refusal(wordDocument({ more: [{ name: 'Macros', children: [] }] }))).toBe('macros');
    expect(refusal(wordDocument({ more: [{ name: 'ObjectPool', children: [{ name: '_VBA_PROJECT', data: Buffer.alloc(64) }] }] }))).toBe('macros');
    expect(refusal(wordDocument({ more: [{ name: 'ObjectPool', children: [{ name: 'vba', children: [] }] }] }))).toBe('macros');
  });

  it('refuses a document behind a password, encrypted or obfuscated', () => {
    expect(refusal(wordDocument({ flags: 0x0200 | 0x0100 }))).toBe('encrypted');
    expect(refusal(wordDocument({ flags: 0x0200 | 0x8000 }))).toBe('encrypted');
  });

  it('refuses a header that lies: its version, its sector size, its counts', () => {
    const doc = wordDocument();
    expect(refusal(doc.subarray(0, 0x30))).toBe('unreadable');
    expect(refusal(changed(doc, (copy) => copy.writeUInt8(0, 7)))).toBe('unreadable');
    expect(refusal(changed(doc, (copy) => copy.writeUInt16LE(0xfeff, 0x1c)))).toBe('unreadable');
    expect(refusal(changed(doc, (copy) => copy.writeUInt16LE(12, 0x1e)))).toBe('unreadable');
    expect(refusal(changed(doc, (copy) => copy.writeUInt16LE(4, 0x1a)))).toBe('unreadable');
    expect(refusal(changed(doc, (copy) => copy.writeUInt16LE(7, 0x20)))).toBe('unreadable');
    expect(refusal(changed(doc, (copy) => copy.writeUInt32LE(512, 0x38)))).toBe('unreadable');
    expect(refusal(changed(doc, (copy) => copy.writeUInt32LE(0x10000, 0x2c)))).toBe('unreadable');
    expect(refusal(changed(doc, (copy) => copy.writeUInt32LE(0xffffffff, 0x48)))).toBe('unreadable');
    // Its mini FAT, read when a stream lies in the mini stream.
    expect(refusal(changed(wordDocument({ table: Buffer.alloc(100) }), (copy) => copy.writeUInt32LE(0xffffff, 0x40)))).toBe('unreadable');
  });

  it('refuses a chain that loops, leaves the file, or does not cover its stream', () => {
    const doc = wordDocument();
    const start = doc.readUInt32LE(entry(1) + 0x74);
    const fat = (n: number) => sectorAt(0) + 4 * n;
    expect(refusal(changed(doc, (copy) => copy.writeUInt32LE(start + 1, fat(start + 3))))).toBe('unreadable');
    expect(refusal(changed(doc, (copy) => copy.writeUInt32LE(5000, fat(start + 2))))).toBe('unreadable');
    // A link the FAT can hold, to a sector the file does not have.
    expect(refusal(changed(doc, (copy) => copy.writeUInt32LE(100, fat(start + 2))))).toBe('unreadable');
    expect(refusal(changed(doc, (copy) => copy.writeUInt32LE(8192, entry(1) + 0x78)))).toBe('unreadable');
    // Longer than its size: it runs on into the table's chain.
    expect(refusal(changed(doc, (copy) => copy.writeUInt32LE(start + 8, fat(start + 7))))).toBe('unreadable');
    // In the mini stream: a mini sector past it.
    const small = wordDocument({ table: Buffer.alloc(100, 2) });
    expect(refusal(changed(small, (copy) => copy.writeUInt32LE(40, entry(2) + 0x74)))).toBe('unreadable');
    expect(refusal(changed(small, (copy) => copy.writeUInt32LE(1000, entry(2) + 0x78)))).toBe('unreadable');
    // A mini sector its table ends at, past the mini stream.
    const past = changed(small, (copy) => {
      copy.writeUInt32LE(9, entry(2) + 0x74);
      copy.writeUInt32LE(50, entry(2) + 0x78);
      copy.writeUInt32LE(0xfffffffe, sectorAt(copy.readUInt32LE(0x3c)) + 4 * 9);
    });
    expect(refusal(past)).toBe('unreadable');
  });

  it('refuses a directory that lies: a tree of siblings that loops or leaves it, a name twice, a root that is none, past its entries', () => {
    const doc = wordDocument();
    expect(refusal(changed(doc, (copy) => copy.writeUInt32LE(1, entry(2) + 0x48)))).toBe('unreadable');
    expect(refusal(changed(doc, (copy) => copy.writeUInt32LE(0, entry(2) + 0x48)))).toBe('unreadable');
    expect(refusal(changed(doc, (copy) => copy.writeUInt32LE(9, entry(2) + 0x48)))).toBe('unreadable');
    expect(refusal(compoundFile([{ name: 'WordDocument', data: wordStream() }, { name: 'wordDocument', data: wordStream() }, { name: '1Table', data: Buffer.alloc(64) }]))).toBe('unreadable');
    expect(refusal(changed(doc, (copy) => copy.writeUInt8(1, entry(0) + 0x42)))).toBe('unreadable');
    expect(refusal(doc, { entries: 3 })).toBe('unreadable');
  });
});
