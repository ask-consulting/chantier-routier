/** The parts every workbook has: a zip without them is not one, whatever its name. */
const WORKBOOK_PARTS = ['[Content_Types].xml', 'xl/workbook.xml'];

/** Entries a workbook may list: past that, not a schedule of prices — refused. */
const ENTRIES_MAX = 10_000;

/**
 * Whether a zip's own index — its central directory, read in place, nothing
 * inflated — lists a workbook's parts. Its sheets are read later, by the
 * import's reader; an archive it cannot read fails the draft, never the
 * worksite.
 */
export function isWorkbookArchive(bytes: Buffer): boolean {
  // The index's end: 22 bytes, then a comment of up to 65 535.
  const from = Math.max(0, bytes.length - 22 - 0xffff);
  let end = -1;
  for (let at = bytes.length - 22; at >= from && end < 0; at -= 1) {
    end = bytes.readUInt32LE(at) === 0x06054b50 ? at : -1;
  }
  if (end < 0) {
    return false;
  }
  const count = bytes.readUInt16LE(end + 10);
  if (count > ENTRIES_MAX) {
    return false;
  }
  let at = bytes.readUInt32LE(end + 16);
  const names = new Set<string>();
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > end || bytes.readUInt32LE(at) !== 0x02014b50) {
      return false;
    }
    const nameLength = bytes.readUInt16LE(at + 28);
    names.add(bytes.toString('latin1', at + 46, Math.min(at + 46 + nameLength, end)));
    at += 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  return WORKBOOK_PARTS.every((part) => names.has(part));
}
