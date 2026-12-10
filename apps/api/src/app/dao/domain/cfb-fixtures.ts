/**
 * Compound Files made up for the tests, of the shape a Word 97-2003 document
 * has: no real tender. Version 3, sectors of 512 bytes; a stream under 4 096
 * bytes goes in the mini stream, as Word writes it.
 */
export interface CompoundNode {
  name: string;
  /** A stream's bytes; none for a storage. */
  data?: Buffer;
  children?: CompoundNode[];
}

const FREE = 0xffffffff;
const END = 0xfffffffe;
const SIZE = 512;

/** A Word document's FIB base, then its text: `flags` at 0x0A (fWhichTblStm 0x0200, fEncrypted 0x0100, fObfuscated 0x8000). */
export function wordStream(flags = 0x0200, size = 4096): Buffer {
  const out = Buffer.alloc(size);
  out.writeUInt16LE(0xa5ec, 0);
  out.writeUInt16LE(0x00c1, 2);
  out.writeUInt16LE(flags, 0x0a);
  return out;
}

/** A .doc as Word writes one: its document stream, its table stream, and what else is given. */
export function wordDocument({ flags = 0x0200, table = Buffer.alloc(4096, 1), more = [] as CompoundNode[] } = {}): Buffer {
  return compoundFile([{ name: 'WordDocument', data: wordStream(flags) }, { name: flags & 0x0200 ? '1Table' : '0Table', data: table }, ...more]);
}

export function compoundFile(top: CompoundNode[]): Buffer {
  const entries: { node: CompoundNode; type: number; child: number; right: number; start: number; size: number }[] = [];
  const add = (node: CompoundNode, type: number): number => {
    const index = entries.length;
    entries.push({ node, type, child: FREE, right: FREE, start: END, size: 0 });
    return index;
  };
  const place = (nodes: CompoundNode[], parent: number) => {
    let previous = -1;
    for (const node of nodes) {
      const index = add(node, node.data ? 2 : 1);
      if (previous < 0) entries[parent]!.child = index;
      else entries[previous]!.right = index;
      previous = index;
      if (!node.data) place(node.children ?? [], index);
    }
  };
  add({ name: 'Root Entry' }, 5);
  place(top, 0);

  const sectors: Buffer[] = [Buffer.alloc(SIZE)];
  const fat: number[] = [0xfffffffd];
  const chain = (data: Buffer): number => {
    const count = Math.max(1, Math.ceil(data.length / SIZE));
    const first = sectors.length;
    for (let i = 0; i < count; i += 1) {
      const sector = Buffer.alloc(SIZE);
      data.copy(sector, 0, i * SIZE, (i + 1) * SIZE);
      sectors.push(sector);
      fat.push(i === count - 1 ? END : first + i + 1);
    }
    return first;
  };
  const directory = Buffer.alloc(Math.ceil(entries.length / 4) * SIZE);
  const mini: Buffer[] = [];
  const miniFat: number[] = [];
  for (const entry of entries) {
    const data = entry.node.data;
    if (!data) continue;
    entry.size = data.length;
    if (data.length >= 4096) continue;
    const count = Math.max(1, Math.ceil(data.length / 64));
    const first = mini.length;
    for (let i = 0; i < count; i += 1) {
      const piece = Buffer.alloc(64);
      data.copy(piece, 0, i * 64, (i + 1) * 64);
      mini.push(piece);
      miniFat.push(i === count - 1 ? END : first + i + 1);
    }
    entry.start = first;
  }
  const directoryStart = chain(directory);
  let miniFatStart = END;
  if (mini.length > 0) {
    const table = Buffer.alloc(Math.ceil((miniFat.length * 4) / SIZE) * SIZE, 0xff);
    miniFat.forEach((value, i) => table.writeUInt32LE(value, 4 * i));
    miniFatStart = chain(table);
    const stream = Buffer.concat(mini);
    entries[0]!.start = chain(stream);
    entries[0]!.size = stream.length;
  }
  for (const entry of entries) {
    if (entry.node.data && entry.node.data.length >= 4096) entry.start = chain(entry.node.data);
  }
  entries.forEach((entry, i) => {
    const at = i * 128;
    const name = Buffer.from(`${entry.node.name}\0`, 'utf16le');
    name.copy(directory, at);
    directory.writeUInt16LE(name.length, at + 0x40);
    directory[at + 0x42] = entry.type;
    directory[at + 0x43] = 1;
    directory.writeUInt32LE(FREE, at + 0x44);
    directory.writeUInt32LE(entry.right, at + 0x48);
    directory.writeUInt32LE(entry.child, at + 0x4c);
    directory.writeUInt32LE(entry.start, at + 0x74);
    directory.writeUInt32LE(entry.size, at + 0x78);
  });
  for (let i = 0; i < directory.length / SIZE; i += 1) directory.copy(sectors[directoryStart + i]!, 0, i * SIZE, (i + 1) * SIZE);
  if (fat.length > SIZE / 4) throw new Error('A made-up file of one FAT sector at most');
  fat.forEach((value, i) => sectors[0]!.writeUInt32LE(value, 4 * i));
  for (let i = fat.length; i < SIZE / 4; i += 1) sectors[0]!.writeUInt32LE(FREE, 4 * i);

  const header = Buffer.alloc(SIZE);
  Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(header, 0);
  header.writeUInt16LE(0x3e, 0x18);
  header.writeUInt16LE(3, 0x1a);
  header.writeUInt16LE(0xfffe, 0x1c);
  header.writeUInt16LE(9, 0x1e);
  header.writeUInt16LE(6, 0x20);
  header.writeUInt32LE(1, 0x2c);
  header.writeUInt32LE(directoryStart, 0x30);
  header.writeUInt32LE(4096, 0x38);
  header.writeUInt32LE(miniFatStart, 0x3c);
  header.writeUInt32LE(miniFatStart === END ? 0 : 1, 0x40);
  header.writeUInt32LE(END, 0x44);
  header.writeUInt32LE(0, 0x48);
  header.writeUInt32LE(0, 0x4c);
  for (let i = 1; i < 109; i += 1) header.writeUInt32LE(FREE, 0x4c + 4 * i);
  return Buffer.concat([header, ...sectors]);
}

/** Where a sector lies in a file of 512-byte sectors. */
export const sectorAt = (n: number): number => (n + 1) * SIZE;

/** A piece of a .doc's text: Windows-1252 one byte a character, or UTF-16. */
export interface TextPiece {
  text: string;
  compressed?: boolean;
}

/** Where a .doc's FIB says the piece table is, and how many characters the main text holds. */
const FIB = { lw: 0x22 + 2 * 14, fcLcb: 0x22 + 2 * 14 + 2 + 4 * 22, textAt: 0x400 };
const fcLcbOf = (cslw: number) => FIB.lw + 2 + 4 * cslw;

/**
 * A Word 97-2003 document of the given pieces, written byte by byte as MS-DOC
 * lays it out: its FIB, its text in the WordDocument stream from 0x400, its
 * piece table (CLX) in 1Table. `ccpText` and `clx` stand in for what a writer
 * would put there, to test what is refused.
 */
export function textDocument(pieces: TextPiece[], options: { ccpText?: number; cslw?: number; clxPrefix?: Buffer; sameBytes?: boolean; edit?: (word: Buffer, table: Buffer) => void } = {}): Buffer {
  const cslw = options.cslw ?? 22;
  const fcLcb = fcLcbOf(cslw);
  const bytes = pieces.map(({ text, compressed }) => (compressed ? Buffer.from(text, 'latin1') : Buffer.from(text, 'utf16le')));
  // `sameBytes`: every piece points at the first one's bytes, written once.
  const written = options.sameBytes ? bytes.slice(0, 1) : bytes;
  const word = Buffer.alloc(Math.max(4096, FIB.textAt + written.reduce((sum, one) => sum + one.length, 0) + 512));
  word.writeUInt16LE(0xa5ec, 0);
  word.writeUInt16LE(0x00c1, 2);
  word.writeUInt16LE(0x0200, 0x0a);
  word.writeUInt16LE(14, 0x20);
  word.writeUInt16LE(cslw, FIB.lw);
  const characters = pieces.reduce((sum, one) => sum + one.text.length, 0);
  if (cslw >= 4) word.writeUInt32LE(options.ccpText ?? characters, FIB.lw + 2 + 12);
  word.writeUInt16LE(93, fcLcb);
  const n = pieces.length;
  const plc = Buffer.alloc(4 * (n + 1) + 8 * n);
  let cp = 0;
  let fc = FIB.textAt;
  pieces.forEach((piece, i) => {
    plc.writeUInt32LE(cp, 4 * i);
    cp += piece.text.length;
    const at = options.sameBytes ? FIB.textAt : fc;
    bytes[i].copy(word, at);
    plc.writeUInt32LE(piece.compressed ? (at * 2) | 0x40000000 : at, 4 * (n + 1) + 8 * i + 2);
    fc += bytes[i].length;
  });
  plc.writeUInt32LE(cp, 4 * n);
  const head = Buffer.alloc(5);
  head[0] = 0x02;
  head.writeUInt32LE(plc.length, 1);
  const clx = Buffer.concat([options.clxPrefix ?? Buffer.alloc(0), head, plc]);
  const table = Buffer.alloc(4096, 0);
  clx.copy(table, 0);
  word.writeUInt32LE(0, fcLcb + 2 + 8 * 33);
  word.writeUInt32LE(clx.length, fcLcb + 2 + 8 * 33 + 4);
  options.edit?.(word, table);
  return compoundFile([{ name: 'WordDocument', data: word }, { name: '1Table', data: table }]);
}

/** Where the FIB of `textDocument` keeps the piece table's place and length, and the main text's length. */
export const TEXT_FIB = { fcClx: FIB.fcLcb + 2 + 8 * 33, lcbClx: FIB.fcLcb + 2 + 8 * 33 + 4, ccpText: FIB.lw + 2 + 12, csw: 0x20, cslw: FIB.lw, cbRgFcLcb: FIB.fcLcb };
