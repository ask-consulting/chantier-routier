/** What an Office archive is by its parts: a zip without them is neither, whatever its name. */
const TYPES = '[Content_Types].xml';
const WORKBOOK = 'xl/workbook.xml';
const DOCUMENT = 'word/document.xml';
/** A macro project. */
const MACROS = /(^|\/)vbaproject\.bin$/;

/** Entries a workbook may list: past that, not a schedule of prices — refused. */
const ENTRIES_MAX = 10_000;

/**
 * What a zip's own index — its central directory, read in place, nothing
 * inflated — says it is: a workbook, a Word document, or neither. One that
 * lists both parts is neither. Its contents are read later; an archive that
 * cannot be read fails the draft, never the worksite.
 */
export function officeArchiveKind(bytes: Buffer): 'xlsx' | 'docx' | null {
  const names = archiveNames(bytes);
  // Macros are never taken: a .docm or .xlsm renamed lists its project.
  if (names === null || !names.has(TYPES) || names.has(WORKBOOK) === names.has(DOCUMENT) || [...names].some((name) => MACROS.test(name.toLowerCase()))) {
    return null;
  }
  return names.has(WORKBOOK) ? 'xlsx' : 'docx';
}

export const isWorkbookArchive = (bytes: Buffer): boolean => officeArchiveKind(bytes) === 'xlsx';

/** The names a zip's index lists; null when it is not a zip's, or lists past `ENTRIES_MAX`. */
function archiveNames(bytes: Buffer): Set<string> | null {
  if (bytes.length < 22) {
    return null;
  }
  // The index's end: 22 bytes, then a comment of up to 65 535.
  const from = Math.max(0, bytes.length - 22 - 0xffff);
  let end = -1;
  for (let at = bytes.length - 22; at >= from && end < 0; at -= 1) {
    end = bytes.readUInt32LE(at) === 0x06054b50 ? at : -1;
  }
  if (end < 0) {
    return null;
  }
  const count = bytes.readUInt16LE(end + 10);
  if (count > ENTRIES_MAX) {
    return null;
  }
  let at = bytes.readUInt32LE(end + 16);
  const names = new Set<string>();
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > end || bytes.readUInt32LE(at) !== 0x02014b50) {
      return null;
    }
    const nameLength = bytes.readUInt16LE(at + 28);
    names.add(bytes.toString('latin1', at + 46, Math.min(at + 46 + nameLength, end)));
    at += 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  return names;
}
