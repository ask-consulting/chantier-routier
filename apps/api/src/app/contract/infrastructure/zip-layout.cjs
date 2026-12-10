'use strict';

/*
 * A zip's parts, by its central index alone — never by scanning the file —
 * once the file is laid out exactly as the index says. Plain CommonJS, with no
 * dependency: the API reads an import's workbook with it, and the bounded
 * child that opens a tender's Word documents and workbooks loads this same
 * file by its path. Both read the same parts, by the same rules.
 */

const { TextDecoder } = require('node:util');

class Refused extends Error {
  constructor() {
    super('unreadable');
  }
}
const no = () => {
  throw new Refused();
};

// A BOM at a name's start is part of the name: never taken out in silence.
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** A name as its flags say: UTF-8 with bit 11, as Office writes it; byte by byte otherwise. A name that is no UTF-8 is refused. */
function nameAt(b, from, length, flags) {
  if (!(flags & 0x0800)) return b.toString('latin1', from, from + length);
  try {
    return UTF8.decode(b.subarray(from, from + length));
  } catch {
    return no();
  }
}

/**
 * The parts, by name: each part's local header saying what the index says,
 * then its name, its extra, its data and the descriptor that may follow, from
 * the first byte to the index, the index itself to its end record, nothing
 * before, between or after. No zip64, no encryption, no name twice (whatever
 * its case), no name with a backslash or a NUL; an empty folder is no part.
 * Each entry: name, flags, method, crc, compressedSize, size, local (its
 * header), data (where its data starts).
 */
function zipIndex(b, { entries: entriesMax }) {
  let end = -1;
  for (let at = b.length - 22, from = Math.max(0, b.length - 22 - 0xffff); at >= from; at -= 1) {
    if (b.readUInt32LE(at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  // The end record ends the file, its comment included: nothing after it.
  if (end < 0 || end + 22 + b.readUInt16LE(end + 20) !== b.length) no();
  const count = b.readUInt16LE(end + 10);
  const size = b.readUInt32LE(end + 12);
  const offset = b.readUInt32LE(end + 16);
  if (b.readUInt16LE(end + 4) !== 0 || b.readUInt16LE(end + 6) !== 0 || b.readUInt16LE(end + 8) !== count) no();
  // A zip64 file says 0xffff or 0xffffffff here: never laid out as said, it is refused below.
  if (count > entriesMax || offset + size !== end) no();

  const all = [];
  const parts = new Map();
  const keys = new Set();
  let at = offset;
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > end || b.readUInt32LE(at) !== 0x02014b50) no();
    const nameLength = b.readUInt16LE(at + 28);
    if (at + 46 + nameLength > end) no();
    const flags = b.readUInt16LE(at + 8);
    const entry = {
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
    // An empty folder, as zip -r writes one: no part, but its place in the file counts.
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
    const agrees = (local, central) => local === central || (flags & 8 && local === 0);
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

module.exports = { Refused, zipIndex };
