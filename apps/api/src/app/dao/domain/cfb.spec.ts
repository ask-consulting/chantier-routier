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
const refusal = (file: Buffer, options?: { entries?: number; work?: { steps: number } }): string => {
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

  it('refuses a packaged object wherever it is kept, and keeps an embedded table', () => {
    const embedded = (stream: string) => wordDocument({ more: [{ name: 'ObjectPool', children: [{ name: '_1', children: [{ name: stream, data: Buffer.alloc(8) }] }] }] });
    expect(refusal(embedded('\u0001Ole10Native'))).toBe('unreadable');
    expect(refusal(embedded('\u0001ole10native'))).toBe('unreadable');
    expect(refusal(embedded('\u0001CompObj'))).toBe('read');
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
    // A DIFAT that goes on past the FAT sectors it lists.
    expect(refusal(changed(doc, (copy) => copy.writeUInt32LE(2, 0x44)))).toBe('unreadable');
    // Its mini FAT, read when a stream lies in the mini stream.
    expect(refusal(changed(wordDocument({ table: Buffer.alloc(100) }), (copy) => copy.writeUInt32LE(0xffffff, 0x40)))).toBe('unreadable');
  });

  it('refuses a FAT its header and DIFAT say is far larger than the file, before reading any of it', () => {
    // 8 192 DIFAT sectors chained to their end, each listing 127 FAT sectors: 1 040 213 of them, in a file of 4 MiB.
    const doc = wordDocument();
    const first = (doc.length - 512) / 512;
    const count = 8192;
    const difat = Buffer.alloc(count * 512);
    for (let k = 0; k < count; k += 1) {
      for (let i = 0; i < 127; i += 1) difat.writeUInt32LE(first, 512 * k + 4 * i);
      difat.writeUInt32LE(k === count - 1 ? 0xfffffffe : first + k + 1, 512 * k + 508);
    }
    const file = changed(Buffer.concat([doc, difat]), (copy) => {
      copy.writeUInt32LE(109 + 127 * count, 0x2c);
      copy.writeUInt32LE(first, 0x44);
      copy.writeUInt32LE(count, 0x48);
      for (let i = 1; i < 109; i += 1) copy.writeUInt32LE(first, 0x4c + 4 * i);
    });
    const work = { steps: 0 };
    const started = performance.now();
    expect(refusal(file, { work })).toBe('unreadable');
    expect(work.steps).toBe(0);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('reads a FAT past the header’s 109 sectors by its DIFAT, no further than the DIFAT sectors it counts', () => {
    // 110 FAT sectors, the last listed by one DIFAT sector: the file must have the sectors they describe.
    const doc = wordDocument();
    const first = (doc.length - 512) / 512;
    const total = 110 * 128;
    const file = Buffer.concat([doc, Buffer.alloc((total - first) * 512, 0xff)]);
    const difat = first + 108;
    for (let i = 1; i < 109; i += 1) file.writeUInt32LE(first + i - 1, 0x4c + 4 * i);
    file.writeUInt32LE(first + 109, sectorAt(difat));
    file.writeUInt32LE(0xfffffffe, sectorAt(difat) + 508);
    file.writeUInt32LE(110, 0x2c);
    file.writeUInt32LE(difat, 0x44);
    file.writeUInt32LE(1, 0x48);
    expect(refusal(file)).toBe('read');
    expect(refusal(changed(file, (copy) => copy.writeUInt32LE(0, 0x48)))).toBe('unreadable');
    expect(refusal(changed(file, (copy) => copy.writeUInt32LE(difat, sectorAt(difat) + 508)))).toBe('unreadable');
  });

  it('follows a chain that loops no further than the file’s sectors, whatever size its stream says', () => {
    const doc = wordDocument();
    const start = doc.readUInt32LE(entry(1) + 0x74);
    const looping = changed(doc, (copy) => {
      copy.writeUInt32LE(0xffffffff, entry(1) + 0x78);
      copy.writeUInt32LE(start, sectorAt(0) + 4 * start);
    });
    const sectors = (looping.length - 512) / 512;
    const started = performance.now();
    for (let i = 0; i < 20; i += 1) {
      const work = { steps: 0 };
      expect(refusal(looping, { work })).toBe('unreadable');
      // The FAT and directory read, then the loop followed once round the file at most.
      expect(work.steps).toBeLessThanOrEqual(4 * sectors);
    }
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('follows a directory that loops no further than the sectors its entries need, however large the file', () => {
    const doc = wordDocument();
    const padded = Buffer.concat([doc, Buffer.alloc(4000 * 512)]);
    const looping = changed(padded, (copy) => copy.writeUInt32LE(1, sectorAt(0) + 4 * 1));
    const work = { steps: 0 };
    expect(refusal(looping, { work })).toBe('unreadable');
    // 4 096 entries of 128 bytes: 1 024 sectors of 512, each a link and a read at most.
    expect(work.steps).toBeLessThanOrEqual(2 * 1024 + 16);
  });

  it('reads a name to its NUL, its length saying the same: a name never hides another', () => {
    const vba = wordDocument({ more: [{ name: 'VBA', children: [{ name: 'dir', data: Buffer.alloc(8) }] }] });
    const at = (copy: Buffer) => {
      for (let i = 0; i < 8; i += 1) if (copy.toString('utf16le', entry(i), entry(i) + 6) === 'VBA') return entry(i);
      throw new Error('no VBA entry');
    };
    expect(refusal(vba)).toBe('macros');
    expect(refusal(changed(vba, (copy) => copy.writeUInt16LE(10, at(copy) + 0x40)))).toBe('unreadable');
    // No NUL in its 64 bytes, its length one past them.
    expect(refusal(changed(vba, (copy) => {
      const e = at(copy);
      copy.fill(0x41, e, e + 64);
      copy.writeUInt16LE(66, e + 0x40);
    }))).toBe('unreadable');
  });

  it('refuses a Word document older than Word 97, and a template', () => {
    const older = wordStream();
    older.writeUInt16LE(0x0065, 2);
    expect(refusal(compoundFile([{ name: 'WordDocument', data: older }, { name: '1Table', data: Buffer.alloc(4096, 1) }]))).toBe('unreadable');
    expect(refusal(wordDocument({ flags: 0x0200 | 0x0001 }))).toBe('unreadable');
  });

  it('reads or refuses a file of 22 MiB whose mini FAT runs over the whole file, its work in proportion to what it reads', () => {
    // A .doc whose table stream lies in the mini stream, then sectors up to 22 MiB: its mini FAT chained across them
    // all, its FAT whole (352 sectors, the last 243 listed by two DIFAT sectors).
    const doc = wordDocument({ table: Buffer.alloc(100, 2) });
    const first = (doc.length - 512) / 512;
    const total = (22 * 1024 * 1024) / 512 - 1;
    const file = Buffer.concat([doc, Buffer.alloc((total - first) * 512)]);
    const fatCount = Math.ceil(total / 128);
    const fatAt = [0, ...Array.from({ length: fatCount - 1 }, (_, i) => total - fatCount - 1 + i)];
    const difatAt = [total - 2, total - 1];
    const fat = new Uint32Array(fatCount * 128).fill(0xffffffff);
    for (let i = 0; i < 128; i += 1) fat[i] = file.readUInt32LE(sectorAt(0) + 4 * i);
    const miniFat = file.readUInt32LE(0x3c);
    const last = fatAt[1]! - 1;
    fat[miniFat] = first;
    for (let n = first; n < last; n += 1) fat[n] = n + 1;
    fat[last] = 0xfffffffe;
    fatAt.forEach((at, i) => {
      for (let j = 0; j < 128; j += 1) file.writeUInt32LE(fat[i * 128 + j]!, sectorAt(at) + 4 * j);
    });
    for (let i = 0; i < 109; i += 1) file.writeUInt32LE(fatAt[i]!, 0x4c + 4 * i);
    difatAt.forEach((at, k) => {
      file.fill(0xff, sectorAt(at), sectorAt(at) + 512);
      fatAt.slice(109 + 127 * k, 109 + 127 * (k + 1)).forEach((one, i) => file.writeUInt32LE(one, sectorAt(at) + 4 * i));
      file.writeUInt32LE(k === 0 ? difatAt[1]! : 0xfffffffe, sectorAt(at) + 508);
    });
    file.writeUInt32LE(fatCount, 0x2c);
    file.writeUInt32LE(difatAt[0]!, 0x44);
    file.writeUInt32LE(2, 0x48);
    file.writeUInt32LE(last - first + 2, 0x40);
    // The same file, its mini FAT one sector long again: it reads, its FAT and DIFAT whole.
    const short = changed(file, (copy) => {
      copy.writeUInt32LE(1, 0x40);
      copy.writeUInt32LE(0xfffffffe, sectorAt(0) + 4 * miniFat);
    });
    expect(refusal(short)).toBe('read');
    // Its root, the mini stream, said to run over the same sectors.
    const whole = changed(file, (copy) => {
      copy.writeUInt32LE(first, DIRECTORY + 0x74);
      copy.writeUInt32LE((last - first + 1) * 512, DIRECTORY + 0x78);
    });
    // What it reads of a sound file of the same shape, and of each of the two: the same order, never the file's 45 055 sectors.
    const sound = { steps: 0 };
    refusal(short, { work: sound });
    const started = performance.now();
    for (const one of [file, whole]) {
      const work = { steps: 0 };
      expect(['read', 'unreadable']).toContain(refusal(one, { work }));
      expect(work.steps).toBeLessThanOrEqual(2 * sound.steps + 64);
    }
    expect(performance.now() - started).toBeLessThan(2_000);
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
