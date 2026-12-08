/**
 * What a file is, read from its first bytes — not from its name or the type
 * the browser claims, which anybody can set.
 *
 * Only what a worksite needs: photos (JPEG, PNG, WebP), PDF, and a schedule of
 * prices as a spreadsheet (XLSX) or CSV. HEIC — the iPhone's photo format — is
 * recognised in order to be refused with a clear reason: phones convert to
 * JPEG before sending, and every reader can open a JPEG.
 */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export type SniffedType =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'application/pdf'
  | 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  | 'text/csv'
  | 'image/heic';

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0) =>
  signature.every((byte, index) => bytes[offset + index] === byte);
const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

export function sniffFileType(bytes: Uint8Array, declaredName = ''): SniffedType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return 'image/jpeg';
  }
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png';
  }
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (ascii(bytes, 0, 5) === '%PDF-') {
    return 'application/pdf';
  }
  if (ascii(bytes, 4, 8) === 'ftyp' && ['heic', 'heix', 'mif1', 'msf1', 'hevc'].includes(ascii(bytes, 8, 12))) {
    return 'image/heic';
  }
  // A zip archive: an XLSX is one. Its name is the only cheap way to tell it
  // from any other archive; the contents are not opened here.
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) && /\.xlsx$/i.test(declaredName)) {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (/\.csv$/i.test(declaredName) && isText(bytes)) {
    return 'text/csv';
  }
  return null;
}

/** No control character but tabs and line breaks: text, not a binary renamed `.csv`. */
function isText(bytes: Uint8Array): boolean {
  return bytes.length > 0 && bytes.every((byte) => byte >= 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d);
}
