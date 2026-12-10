import { crc32, deflateRawSync } from 'node:zlib';
import { strToU8, unzipSync } from 'fflate';
import { xlsxOf } from './xlsx-fixtures';

/** A zip written byte by byte for the tests, each field as given: what a writer that lies would write. No real file. */
export interface CraftedEntry {
  name: string;
  data: Buffer;
  /** 8: deflated (`raw`, or `data` deflated); 0: stored. */
  method?: 0 | 8;
  raw?: Buffer;
  /** A descriptor after the data, its sizes said there and not in the local header. */
  descriptor?: boolean;
  /** What the local header says, when it says otherwise than the index. */
  localName?: string;
  /** The name's bytes in both headers, as given: a name that is no UTF-8. */
  nameBytes?: Buffer;
  localCompressedSize?: number;
  localFlags?: number;
  localMethod?: number;
  /** In both headers alike. */
  flags?: number;
  method12?: boolean;
  crc?: number;
  centralExtra?: Buffer;
}

export function craftedZip(
  entries: CraftedEntry[],
  { before = Buffer.alloc(0) as Buffer, between = Buffer.alloc(0) as Buffer, comment = Buffer.alloc(0) as Buffer, after = Buffer.alloc(0) as Buffer, sizeCoversBetween = false } = {},
): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const method = entry.method12 ? 12 : (entry.method ?? 0);
    const compressed = method === 8 ? (entry.raw ?? deflateRawSync(entry.data)) : entry.data;
    const crc = entry.crc ?? crc32(entry.data);
    const flags = (entry.flags ?? 0) | (entry.descriptor ? 8 : 0);
    // Bit 11 says the name is UTF-8.
    const encoding = (entry.flags ?? 0) & 0x0800 ? 'utf8' : 'latin1';
    const name = entry.nameBytes ?? Buffer.from(entry.name, encoding);
    const localName = entry.nameBytes ?? Buffer.from(entry.localName ?? entry.name, encoding);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(entry.localFlags ?? flags, 6);
    local.writeUInt16LE(entry.localMethod ?? method, 8);
    local.writeUInt32LE(entry.descriptor ? 0 : crc, 14);
    local.writeUInt32LE(entry.localCompressedSize ?? (entry.descriptor ? 0 : compressed.length), 18);
    local.writeUInt32LE(entry.descriptor ? 0 : entry.data.length, 22);
    local.writeUInt16LE(localName.length, 26);
    const descriptor = Buffer.alloc(entry.descriptor ? 16 : 0);
    if (entry.descriptor) {
      descriptor.writeUInt32LE(0x08074b50, 0);
      descriptor.writeUInt32LE(crc, 4);
      descriptor.writeUInt32LE(compressed.length, 8);
      descriptor.writeUInt32LE(entry.data.length, 12);
    }
    const record = Buffer.concat([local, localName, compressed, descriptor]);
    const extra = entry.centralExtra ?? Buffer.alloc(0);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(extra.length, 30);
    central.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([central, name, extra]));
    locals.push(record);
    offset += record.length;
  }
  const index = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(index.length + (sizeCoversBetween ? between.length : 0), 12);
  end.writeUInt32LE(offset + before.length, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...locals, before, index, between, end, comment, after]);
}

/** A workbook's own parts, laid out as a writer would, each as given. */
export function workbookEntries(): CraftedEntry[] {
  return workbookParts();
}

/** The text a hidden part carries: never read. */
export const HIDDEN = 'CACHÉ';

/** A workbook's own parts, its one sheet pointing at a shared string it does not carry. */
function workbookParts(): CraftedEntry[] {
  const sheet = '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>VISIBLE</t></is></c><c r="B1" t="s"><v>0</v></c></row></sheetData></worksheet>';
  const parts = unzipSync(xlsxOf([sheet]));
  return Object.entries(parts).map(([name, data]) => ({ name, data: Buffer.from(data) }));
}

/** A shared strings part, as a local record of its own, stored: what a reader that scans the file would find. */
export function hiddenRecord(): Buffer {
  return craftedZip([{ name: 'xl/sharedStrings.xml', data: Buffer.from(strToU8(`<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>${HIDDEN}</t></si></sst>`)) }]).subarray(0, -(46 + 20 + 22));
}

/**
 * Workbooks whose index says one thing and whose bytes hold another: a shared
 * strings part no index lists. (a)-(c) and the bytes outside the index lie
 * about the file; (d)-(f) and the comment only hide bytes inside it.
 */
export function hostileWorkbooks(): Record<string, { bytes: Uint8Array; laidOut: boolean }> {
  const parts = workbookParts();
  const hidden = hiddenRecord();
  const pad = (entry: Partial<CraftedEntry>, data: Buffer = hidden): CraftedEntry => ({ name: 'docProps/custom.xml', data, ...entry });
  const deflatedStored = deflateRawSync(hidden, { level: 0 });
  return {
    'a local compressed size other than the index’s': { bytes: craftedZip([...parts, pad({ localCompressedSize: 0 })]), laidOut: false },
    'a local name other than the index’s': { bytes: craftedZip([...parts, pad({ localName: 'xl/sharedStrings.xml' }, hidden.subarray(30 + 'xl/sharedStrings.xml'.length))]), laidOut: false },
    'a descriptor said in the local header only': { bytes: craftedZip([...parts, pad({ localFlags: 8 })]), laidOut: false },
    'a record inside stored data, its sizes after it': { bytes: craftedZip([...parts, pad({ descriptor: true })]), laidOut: true },
    'a record inside a stored deflate block, its sizes after it': { bytes: craftedZip([...parts, pad({ method: 8, raw: deflatedStored, descriptor: true })]), laidOut: true },
    'a record inside the index’s extra field': { bytes: craftedZip(parts.map((part, i) => (i === 0 ? { ...part, centralExtra: hidden } : part))), laidOut: true },
    'a record between the parts and the index': { bytes: craftedZip(parts, { before: hidden }), laidOut: false },
    'a record between the index and its end': { bytes: craftedZip(parts, { between: hidden }), laidOut: false },
    'a record between the index and its end, the index’s size said to cover it': { bytes: craftedZip(parts, { between: hidden, sizeCoversBetween: true }), laidOut: false },
    'a record after the end': { bytes: craftedZip(parts, { after: hidden }), laidOut: false },
    'a record inside the end’s comment': { bytes: craftedZip(parts, { comment: hidden }), laidOut: true },
  };
}
