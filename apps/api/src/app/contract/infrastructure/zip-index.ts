import { ContractImportFileException } from '../domain/contract-import.exceptions';

/** A part of a zip as its central index lists it: what is read of it, and only that. */
export interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  crc: number;
  compressedSize: number;
  size: number;
  /** Where its local header lies. */
  local: number;
  /** Where its data starts, once its local header was checked. */
  data: number;
}

const ENTRIES_MAX = 10_000;
const no = (): never => {
  throw new ContractImportFileException('unreadable');
};

const UTF8 = new TextDecoder('utf-8', { fatal: true });

/** A name as its flags say: UTF-8 with bit 11, as Office writes it; byte by byte otherwise. A name that is no UTF-8 is refused. */
function nameAt(b: Buffer, from: number, length: number, flags: number): string {
  if (!(flags & 0x0800)) {
    return b.toString('latin1', from, from + length);
  }
  try {
    return UTF8.decode(b.subarray(from, from + length));
  } catch {
    throw new ContractImportFileException('unreadable');
  }
}

/**
 * A zip's parts, by its central index alone — never by scanning the file —
 * once the file is laid out exactly as the index says: each part's local
 * header saying what the index says, then its name, its extra, its data and
 * the descriptor that may follow, from the first byte to the index, the index
 * itself to its end record, nothing before, between or after. No zip64, no
 * encryption, no name twice (whatever its case), no name with a backslash or
 * a NUL; an empty folder is no part. The bounded reading of a tender's files
 * holds a workbook to the same rules: both read the same parts.
 */
export function zipIndex(b: Buffer): Map<string, ZipEntry> {
  let end = -1;
  for (let at = b.length - 22, from = Math.max(0, b.length - 22 - 0xffff); at >= from; at -= 1) {
    if (b.readUInt32LE(at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0 || end + 22 + b.readUInt16LE(end + 20) !== b.length) no();
  const count = b.readUInt16LE(end + 10);
  const size = b.readUInt32LE(end + 12);
  const offset = b.readUInt32LE(end + 16);
  if (b.readUInt16LE(end + 4) !== 0 || b.readUInt16LE(end + 6) !== 0 || b.readUInt16LE(end + 8) !== count) no();
  // A zip64 file says 0xffff or 0xffffffff here: never laid out as said, it is refused below.
  if (count > ENTRIES_MAX || offset + size !== end) no();

  const all: ZipEntry[] = [];
  const parts = new Map<string, ZipEntry>();
  const keys = new Set<string>();
  let at = offset;
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > end || b.readUInt32LE(at) !== 0x02014b50) no();
    const nameLength = b.readUInt16LE(at + 28);
    if (at + 46 + nameLength > end) no();
    const flags = b.readUInt16LE(at + 8);
    const entry: ZipEntry = {
      name: nameAt(b, at + 46, nameLength, flags),
      flags,
      method: b.readUInt16LE(at + 10),
      crc: b.readUInt32LE(at + 16),
      compressedSize: b.readUInt32LE(at + 20),
      size: b.readUInt32LE(at + 24),
      local: b.readUInt32LE(at + 42),
      data: 0,
    };
    if (entry.flags & 1) no();
    if (entry.name.length === 0 || entry.name.includes('\\') || entry.name.includes('\0')) no();
    all.push(entry);
    at += 46 + nameLength + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
    if (entry.name.endsWith('/')) {
      if (entry.method !== 0 || entry.compressedSize !== 0 || entry.size !== 0) no();
      continue;
    }
    const key = entry.name.toLowerCase();
    if (keys.has(key)) no();
    keys.add(key);
    parts.set(entry.name, entry);
  }
  // The entries fill the size the end record gives the index, which runs to that record.
  if (at !== offset + size) no();

  let cursor = 0;
  for (const entry of [...all].sort((x, y) => x.local - y.local)) {
    const h = entry.local;
    if (h !== cursor || h + 30 > offset || b.readUInt32LE(h) !== 0x04034b50) no();
    const nameLength = b.readUInt16LE(h + 26);
    const flags = b.readUInt16LE(h + 6);
    if (flags !== entry.flags || b.readUInt16LE(h + 8) !== entry.method || nameAt(b, h + 30, nameLength, flags) !== entry.name) no();
    // CRC and sizes: the index's, or nothing when a descriptor follows the data.
    const agrees = (local: number, central: number) => local === central || (flags & 8 && local === 0);
    if (!agrees(b.readUInt32LE(h + 14), entry.crc) || !agrees(b.readUInt32LE(h + 18), entry.compressedSize) || !agrees(b.readUInt32LE(h + 22), entry.size)) no();
    entry.data = h + 30 + nameLength + b.readUInt16LE(h + 28);
    cursor = entry.data + entry.compressedSize;
    if (entry.flags & 8) {
      const signed = cursor + 4 <= offset && b.readUInt32LE(cursor) === 0x08074b50 ? 4 : 0;
      const d = cursor + signed;
      if (d + 12 > offset || b.readUInt32LE(d) !== entry.crc || b.readUInt32LE(d + 4) !== entry.compressedSize || b.readUInt32LE(d + 8) !== entry.size) no();
      cursor = d + 12;
    }
  }
  if (cursor !== offset) no();
  return parts;
}
