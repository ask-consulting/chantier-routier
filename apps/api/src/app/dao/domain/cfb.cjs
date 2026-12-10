'use strict';

/*
 * A Word 97-2003 document (.doc): a Compound File (MS-CFB) holding a
 * `WordDocument` stream. Plain CommonJS, with no dependency: the API reads it
 * when a file is sent, and the bounded child that reads a document's text
 * loads this same file by its path. Every chain is followed with a count,
 * every offset checked against the file: a file that lies is refused, never
 * followed.
 */

const SIGNATURE = Buffer.from('d0cf11e0a1b11ae1', 'hex');
const END = 0xfffffffe;
const FREE = 0xffffffff;
const ENTRIES_MAX = 4096;
const MINI_CUTOFF = 4096;

class Refused extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}
const no = (reason = 'unreadable') => {
  throw new Refused(reason);
};

/** The file's streams, by their path from the root; null when it is no Compound File it can trust. */
function openCompound(b, entriesMax, work) {
  if (b.length < 512 || !b.subarray(0, 8).equals(SIGNATURE)) no();
  const major = b.readUInt16LE(0x1a);
  const shift = b.readUInt16LE(0x1e);
  if (b.readUInt16LE(0x1c) !== 0xfffe || !((major === 3 && shift === 9) || (major === 4 && shift === 12))) no();
  if (b.readUInt16LE(0x20) !== 6 || b.readUInt32LE(0x38) !== MINI_CUTOFF) no();
  const size = 1 << shift;
  const sectors = Math.floor((b.length - size) / size);
  const sector = (n) => {
    work.steps += 1;
    if (!(n < sectors)) no();
    return b.subarray((n + 1) * size, (n + 2) * size);
  };

  const per = size / 4;
  const fatCount = b.readUInt32LE(0x2c);
  const difatCount = b.readUInt32LE(0x48);
  // No more FAT sectors than the file's sectors need: what is made below is the file's size, never what a header says.
  if (fatCount > Math.ceil(sectors / per)) no();
  const fatSectors = [];
  for (let i = 0; i < 109 && fatSectors.length < fatCount; i += 1) fatSectors.push(b.readUInt32LE(0x4c + 4 * i));
  let difat = b.readUInt32LE(0x44);
  // The DIFAT sectors its header counts, at most, each adding per - 1 of them; its chain ends where they are all listed.
  for (let walked = 0; fatSectors.length < fatCount; walked += 1) {
    if (walked >= difatCount) no();
    const s = sector(difat);
    for (let i = 0; i < per - 1 && fatSectors.length < fatCount; i += 1) fatSectors.push(s.readUInt32LE(4 * i));
    difat = s.readUInt32LE(size - 4);
  }
  if (difat !== END && difat !== FREE) no();
  const fat = new Uint32Array(fatCount * per);
  fatSectors.forEach((n, i) => {
    const s = sector(n);
    for (let j = 0; j < per; j += 1) fat[i * per + j] = s.readUInt32LE(4 * j);
  });

  /** The sectors of a chain, at most `limit` — what its size needs, never more than the file has: it must end. */
  const chain = (start, next, wanted) => {
    // A link that loops is followed no further than the file's own sectors, whatever size its entry says.
    const limit = Math.min(wanted, sectors);
    const out = [];
    // A link outside the table, or one that loops, never meets its end within the limit.
    for (let n = start; n !== END; n = next(n)) {
      work.steps += 1;
      if (out.length >= limit) no();
      out.push(n);
    }
    return out;
  };

  const inFat = (n) => fat[n];
  // No more directory sectors than its entries need: a chain that loops stops there, not at the file's end.
  const directory = chain(b.readUInt32LE(0x30), inFat, Math.ceil(entriesMax / (size / 128))).map(sector);
  if (directory.length * (size / 128) > entriesMax) no();
  const entries = [];
  for (const s of directory) {
    for (let at = 0; at < size; at += 128) {
      const e = s.subarray(at, at + 128);
      const type = e[0x42];
      if (type === 0) {
        entries.push(null);
        continue;
      }
      // A name its 64 bytes hold, read to its NUL, and its length saying the same: never a name that hides another.
      let nul = 0;
      while (nul < 32 && e.readUInt16LE(2 * nul) !== 0) nul += 1;
      if (nul === 32 || e.readUInt16LE(0x40) !== (nul + 1) * 2) no();
      // Its low 32 bits: a stream's chain must cover them, and no file sent is near 4 GiB.
      const bytes = e.readUInt32LE(0x78);
      entries.push({
        name: e.toString('utf16le', 0, 2 * nul),
        type,
        left: e.readUInt32LE(0x44),
        right: e.readUInt32LE(0x48),
        child: e.readUInt32LE(0x4c),
        start: e.readUInt32LE(0x74),
        size: bytes,
      });
    }
  }
  const root = entries[0];
  if (!root || root.type !== 5) no();

  /** A storage's children, by name in lower case: its tree of siblings walked once. */
  const childrenOf = (entry) => {
    const found = new Map();
    const stack = entry.child === 0xffffffff ? [] : [entry.child];
    const seen = new Set();
    while (stack.length > 0) {
      const index = stack.pop();
      const child = entries[index];
      if (!child || seen.has(index) || index === 0) no();
      seen.add(index);
      const key = child.name.toLowerCase();
      if (found.has(key)) no();
      found.set(key, child);
      if (child.left !== 0xffffffff) stack.push(child.left);
      if (child.right !== 0xffffffff) stack.push(child.right);
    }
    return found;
  };

  /**
   * The mini stream, read where it lies: its mini FAT followed link by link
   * on the one chain wanted, a mini sector found in the root's own chain —
   * nothing built to the size its header says.
   */
  let mini = null;
  const miniParts = () => {
    if (mini === null) {
      const count = b.readUInt32LE(0x40);
      // No more mini FAT sectors than the mini stream needs.
      if (count > Math.ceil(Math.ceil(root.size / 64) / per)) no();
      mini = {
        table: chain(count === 0 ? END : b.readUInt32LE(0x3c), inFat, count),
        root: chain(root.start, inFat, Math.ceil(root.size / size)),
      };
    }
    return mini;
  };
  const inMiniFat = (n) => {
    const at = mini.table[Math.floor(n / per)];
    if (at === undefined) no();
    return sector(at).readUInt32LE(4 * (n % per));
  };

  /** A stream's first `limit` bytes; its whole chain followed, within the file's sectors, and found to cover its size. */
  const read = (entry, limit) => {
    const wanted = Math.min(entry.size, limit);
    if (entry.size >= MINI_CUTOFF) {
      const all = chain(entry.start, inFat, Math.ceil(entry.size / size));
      if (all.length * size < entry.size) no();
      return Buffer.concat(all.slice(0, Math.ceil(wanted / size)).map(sector)).subarray(0, wanted);
    }
    const { root: rootSectors } = miniParts();
    const all = chain(entry.start, inMiniFat, Math.ceil(entry.size / 64));
    if (all.length * 64 < entry.size) no();
    const parts = all.map((n) => {
      const at = rootSectors[Math.floor((n * 64) / size)];
      if (at === undefined) no();
      const from = (n * 64) % size;
      return sector(at).subarray(from, from + 64);
    });
    return Buffer.concat(parts).subarray(0, wanted);
  };

  const top = childrenOf(root);
  return {
    /** Every name the file holds, wherever it is. */
    names: entries.filter(Boolean).map((entry) => entry.name),
    /** A stream under the root, its first `limit` bytes; null when there is none. */
    stream(name, limit = Infinity) {
      const entry = top.get(name.toLowerCase());
      return entry && entry.type === 2 ? read(entry, limit) : null;
    },
  };
}

/** Where a Word document's text tables are, by its FIB (MS-DOC 2.5.1). */
const FIB_BASE_BYTES = 0x20;

/**
 * A Word 97-2003 document's two streams — `WordDocument`, its table stream —
 * or `Refused` with why: no Word document (a workbook, a message), macros, a
 * password (encrypted or obfuscated), or a file that lies.
 * `limit`: what to copy of each stream — the API needs only the FIB's base;
 * `entries`: what its directory may list;
 * `work`: counts the sectors read and the links followed, for a test to see they stay in proportion.
 */
function wordDocumentOf(bytes, { limit = Infinity, entries = ENTRIES_MAX, work = { steps: 0 } } = {}) {
  const file = openCompound(bytes, entries, work);
  if (file.names.some((name) => /^(macros|_vba_project|vba)$/i.test(name))) no('macros');
  // A packaged object, which may carry any file: refused wherever it is. An embedded table or chart is kept.
  // eslint-disable-next-line no-control-regex -- the stream's name begins with \u0001.
  if (file.names.some((name) => /^\u0001ole10native$/i.test(name))) no();
  const word = file.stream('WordDocument', Math.max(limit, FIB_BASE_BYTES));
  // Word 97 or later: an older one keeps its macros in the document stream itself.
  if (word === null || word.length < FIB_BASE_BYTES || word.readUInt16LE(0) !== 0xa5ec || word.readUInt16LE(2) < 0x00c1) no();
  const flags = word.readUInt16LE(0x0a);
  // fDot: a template, not a document.
  if (flags & 0x0001) no();
  // fEncrypted, fObfuscated: a password, either way.
  if (flags & 0x0100 || flags & 0x8000) no('encrypted');
  const table = file.stream(flags & 0x0200 ? '1Table' : '0Table', limit);
  if (table === null) no();
  return { word, table };
}

/** Whether these bytes are a Word 97-2003 document a draft may keep: never throws. */
function isWordDocument(bytes) {
  try {
    wordDocumentOf(bytes, { limit: FIB_BASE_BYTES });
    return true;
  } catch {
    return false;
  }
}

module.exports = { Refused, wordDocumentOf, isWordDocument };
