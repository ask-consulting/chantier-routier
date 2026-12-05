/**
 * A photo as it is kept: its pixels, its colours and which way up it is —
 * nothing else the camera wrote.
 *
 * The file is cut, never decoded: the segments (JPEG), chunks (PNG, WebP) that
 * carry anything but the image are dropped by an allowlist, and so is whatever
 * follows the image's end. What is kept:
 *
 * - every segment or chunk that draws the image;
 * - its colours: the ICC profile (JPEG APP2, PNG iCCP, WebP ICCP), PNG sRGB,
 *   gAMA, cHRM and the like, the Adobe segment a CMYK JPEG needs;
 * - which way up it is: a JPEG's Orientation tag, rewritten alone in a minimal
 *   EXIF segment — without it a photo taken sideways shows sideways. The JFIF
 *   segment is rewritten without its thumbnail.
 *
 * A file whose structure does not hold — a length that runs past its end, a
 * missing end, a scan that never closes — is refused: `UnreadableImageError`.
 * Every step moves forward by at least a byte, so a crafted file cannot loop.
 *
 * Idempotent: a file it returns comes back unchanged.
 */
export class UnreadableImageError extends Error {
  constructor(reason: string) {
    super(`Unreadable image: ${reason}`);
  }
}

const fail = (reason: string): never => {
  throw new UnreadableImageError(reason);
};

export function normalizeImage(bytes: Uint8Array, contentType: string): Uint8Array {
  switch (contentType) {
    case 'image/jpeg':
      return normalizeJpeg(bytes);
    case 'image/png':
      return normalizePng(bytes);
    case 'image/webp':
      return normalizeWebp(bytes);
    default:
      return bytes;
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

function startsWith(bytes: Uint8Array, prefix: Uint8Array): boolean {
  return bytes.length >= prefix.length && prefix.every((byte, index) => bytes[index] === byte);
}

// ── JPEG ─────────────────────────────────────────────────────────────────────

const JFIF = ascii('JFIF\0');
const EXIF = ascii('Exif\0\0');
const ICC = ascii('ICC_PROFILE\0');
const ADOBE = ascii('Adobe');

function segment(code: number, body: Uint8Array): Uint8Array {
  const length = body.length + 2;
  return concat([Uint8Array.of(0xff, code, length >> 8, length & 0xff), body]);
}

/** The Orientation tag of an EXIF segment, 2 to 8; `null` when absent, upright or unreadable. */
export function exifOrientation(body: Uint8Array): number | null {
  if (!startsWith(body, EXIF)) {
    return null;
  }
  const tiff = body.subarray(EXIF.length);
  if (tiff.length < 8) {
    return null;
  }
  const little = tiff[0] === 0x49 && tiff[1] === 0x49;
  const big = tiff[0] === 0x4d && tiff[1] === 0x4d;
  if (!little && !big) {
    return null;
  }
  const u16 = (at: number) => (little ? tiff[at]! | (tiff[at + 1]! << 8) : (tiff[at]! << 8) | tiff[at + 1]!);
  const u32 = (at: number) => (little ? u16(at) + u16(at + 2) * 0x10000 : u16(at) * 0x10000 + u16(at + 2));
  if (u16(2) !== 42) {
    return null;
  }
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) {
    return null;
  }
  const count = u16(ifd);
  for (let entry = 0; entry < count; entry++) {
    const at = ifd + 2 + entry * 12;
    if (at + 12 > tiff.length) {
      return null;
    }
    if (u16(at) === 0x0112) {
      const value = u16(at + 8);
      return u16(at + 2) === 3 && u32(at + 4) === 1 && value >= 2 && value <= 8 ? value : null;
    }
  }
  return null;
}

/** An EXIF segment body holding the Orientation tag alone. */
function orientationOnly(orientation: number): Uint8Array {
  return concat([
    EXIF,
    // TIFF header, big-endian, IFD0 at 8
    Uint8Array.of(0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8),
    // one entry: 0x0112, SHORT, count 1, the value; then no next IFD
    Uint8Array.of(0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0),
  ]);
}

/** What an APPn or COM segment becomes: itself, a reduced copy, or nothing. */
function keptApp(code: number, body: Uint8Array): Uint8Array | null {
  if (code === 0xe0 && startsWith(body, JFIF) && body.length >= 14) {
    // Version, units and densities; no thumbnail.
    return segment(code, concat([body.subarray(0, 12), Uint8Array.of(0, 0)]));
  }
  if (code === 0xe1) {
    const orientation = exifOrientation(body);
    return orientation === null ? null : segment(code, orientationOnly(orientation));
  }
  if ((code === 0xe2 && startsWith(body, ICC)) || (code === 0xee && startsWith(body, ADOBE))) {
    return segment(code, body);
  }
  return null;
}

function normalizeJpeg(b: Uint8Array): Uint8Array {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) {
    fail('no start of image');
  }
  const parts: Uint8Array[] = [Uint8Array.of(0xff, 0xd8)];
  let scans = 0;
  let exifKept = false;
  let i = 2;
  for (;;) {
    if (i >= b.length || b[i] !== 0xff) {
      fail('a marker was expected');
    }
    while (i < b.length && b[i] === 0xff) {
      i++;
    }
    if (i >= b.length) {
      fail('truncated marker');
    }
    const code = b[i]!;
    i++;
    if (code === 0xd9) {
      if (scans === 0) {
        fail('no image data');
      }
      // The end of the image: anything after it is not the image, and goes.
      parts.push(Uint8Array.of(0xff, 0xd9));
      return concat(parts);
    }
    if (code === 0x00 || code === 0xd8) {
      fail('unexpected marker');
    }
    if (code === 0x01 || (code >= 0xd0 && code <= 0xd7)) {
      parts.push(Uint8Array.of(0xff, code));
      continue;
    }
    if (i + 2 > b.length) {
      fail('truncated length');
    }
    const length = (b[i]! << 8) | b[i + 1]!;
    if (length < 2 || i + length > b.length) {
      fail('a length runs past the end');
    }
    const body = b.subarray(i + 2, i + length);
    i += length;

    if ((code >= 0xe0 && code <= 0xef) || code === 0xfe) {
      const kept = code === 0xfe ? null : keptApp(code, body);
      // One orientation is enough: a second EXIF segment says nothing more.
      if (kept && !(code === 0xe1 && exifKept)) {
        exifKept ||= code === 0xe1;
        parts.push(kept);
      }
      continue;
    }

    parts.push(segment(code, body));
    if (code === 0xda) {
      // The scan's data, up to the next marker that is not a stuffed 0xFF or a restart.
      scans++;
      const start = i;
      for (;;) {
        if (i + 1 >= b.length) {
          fail('a scan never ends');
        }
        if (b[i] === 0xff) {
          const next = b[i + 1]!;
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
            i += 2;
            continue;
          }
          break;
        }
        i++;
      }
      parts.push(b.subarray(start, i));
    }
  }
}

// ── PNG ──────────────────────────────────────────────────────────────────────

const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

/** Chunks that draw the image, or say its colours; text, EXIF and dates are not among them. */
const PNG_KEPT = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS',
  'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'cICP', 'mDCV', 'cLLI', 'bKGD', 'hIST', 'pHYs',
  'acTL', 'fcTL', 'fdAT',
]);

const isLetter = (byte: number) => (byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a);

function normalizePng(b: Uint8Array): Uint8Array {
  if (!startsWith(b, PNG_SIGNATURE)) {
    fail('no PNG signature');
  }
  const parts: Uint8Array[] = [PNG_SIGNATURE];
  let i = PNG_SIGNATURE.length;
  let first = true;
  for (;;) {
    if (i + 12 > b.length) {
      fail('truncated chunk');
    }
    const length = ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;
    const typeBytes = b.subarray(i + 4, i + 8);
    if (length > 0x7fffffff || !typeBytes.every(isLetter)) {
      fail('a chunk is malformed');
    }
    const end = i + 12 + length;
    if (end > b.length) {
      fail('a length runs past the end');
    }
    const type = String.fromCharCode(...typeBytes);
    if (first && type !== 'IHDR') {
      fail('no header first');
    }
    first = false;
    if (PNG_KEPT.has(type)) {
      parts.push(b.subarray(i, end));
    }
    i = end;
    if (type === 'IEND') {
      return concat(parts);
    }
  }
}

// ── WebP ─────────────────────────────────────────────────────────────────────

const WEBP_KEPT = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
/** VP8X flags: EXIF and XMP present. */
const VP8X_METADATA = 0x08 | 0x04;

const u32le = (b: Uint8Array, at: number) => b[at]! + (b[at + 1]! << 8) + (b[at + 2]! << 16) + b[at + 3]! * 0x1000000;
const le32 = (value: number) => Uint8Array.of(value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >>> 24) & 0xff);

function normalizeWebp(b: Uint8Array): Uint8Array {
  if (b.length < 12 || !startsWith(b, ascii('RIFF')) || !startsWith(b.subarray(8), ascii('WEBP'))) {
    fail('no WebP header');
  }
  const riffEnd = 8 + u32le(b, 4);
  if (riffEnd > b.length || riffEnd < 12) {
    fail('the RIFF size runs past the end');
  }
  const chunks: Uint8Array[] = [];
  let i = 12;
  let image = false;
  while (i < riffEnd) {
    if (i + 8 > riffEnd) {
      fail('truncated chunk');
    }
    const fourcc = String.fromCharCode(...b.subarray(i, i + 4));
    const size = u32le(b, i + 4);
    const dataEnd = i + 8 + size;
    if (dataEnd > riffEnd) {
      fail('a size runs past the end');
    }
    // Chunks are padded to an even length; the last may lack its pad.
    const end = Math.min(dataEnd + (size & 1), riffEnd);
    if (i === 12 && fourcc !== 'VP8 ' && fourcc !== 'VP8L' && fourcc !== 'VP8X') {
      fail('no image first');
    }
    if (WEBP_KEPT.has(fourcc)) {
      image ||= fourcc !== 'VP8X' && fourcc !== 'ICCP' && fourcc !== 'ANIM';
      const chunk = concat([b.subarray(i, dataEnd), size & 1 ? Uint8Array.of(0) : new Uint8Array(0)]);
      if (fourcc === 'VP8X' && size >= 1) {
        chunk[8] = chunk[8]! & ~VP8X_METADATA;
      }
      chunks.push(chunk);
    }
    i = end;
  }
  if (!image) {
    fail('no image data');
  }
  const body = concat([ascii('WEBP'), ...chunks]);
  return concat([ascii('RIFF'), le32(body.length), body]);
}
