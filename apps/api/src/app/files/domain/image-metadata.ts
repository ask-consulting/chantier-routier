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
 *   gAMA, cHRM and the like, the Adobe segment a CMYK JPEG needs (cut to its
 *   normal twelve bytes);
 * - which way up it is: a JPEG's Orientation tag, rewritten alone in a minimal
 *   EXIF segment — without it a photo taken sideways shows sideways. The JFIF
 *   segment is rewritten without its thumbnail.
 *
 * A file whose structure does not hold is refused — `UnreadableImageError`:
 * a length past the end, a marker or chunk outside the allowlist, a table
 * after the last scan, too many segments. The output is written into one
 * buffer, allocated once (the input's size and a few bytes): however the file
 * is built, the memory used stays near its size, and every step moves forward.
 *
 * PDFs and spreadsheets (XLSX, CSV) are left as they are: not normalized.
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

/** Segments outside a scan's data in a JPEG; chunks in a PNG or a WebP. Real photos use a few dozen. */
export const MAX_JPEG_SEGMENTS = 4_096;
export const MAX_CHUNKS = 65_536;
/** What may come out larger than what went in: the minimal EXIF segment, a WebP pad. */
const SLACK = 64;

export function normalizeImage(bytes: Uint8Array, contentType: string): Uint8Array {
  switch (contentType) {
    case 'image/jpeg':
      return normalizeJpeg(bytes);
    case 'image/png':
      return normalizePng(bytes);
    case 'image/webp':
      return normalizeWebp(bytes);
    default:
      // A PDF, a spreadsheet: kept as sent.
      return bytes;
  }
}

/** The output: one buffer, written forward. */
class Output {
  private readonly buffer: Uint8Array;
  at = 0;

  constructor(inputLength: number) {
    this.buffer = new Uint8Array(inputLength + SLACK);
  }

  write(bytes: Uint8Array): void {
    if (this.at + bytes.length > this.buffer.length) {
      fail('output larger than expected');
    }
    this.buffer.set(bytes, this.at);
    this.at += bytes.length;
  }

  /** From `source`, `start` to `end`, without a copy in between. */
  copy(source: Uint8Array, start: number, end: number): void {
    this.write(source.subarray(start, end));
  }

  byte(...values: number[]): void {
    for (const value of values) {
      if (this.at >= this.buffer.length) {
        fail('output larger than expected');
      }
      this.buffer[this.at++] = value;
    }
  }

  set(at: number, value: number): void {
    this.buffer[at] = value;
  }

  result(): Uint8Array {
    return this.buffer.subarray(0, this.at);
  }
}

const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

function startsWith(bytes: Uint8Array, prefix: Uint8Array, at = 0): boolean {
  if (bytes.length - at < prefix.length) {
    return false;
  }
  for (let index = 0; index < prefix.length; index++) {
    if (bytes[at + index] !== prefix[index]) {
      return false;
    }
  }
  return true;
}

// ── JPEG ─────────────────────────────────────────────────────────────────────

const JFIF = ascii('JFIF\0');
const EXIF = ascii('Exif\0\0');
const ICC = ascii('ICC_PROFILE\0');
const ADOBE = ascii('Adobe');
/** « Adobe », version, two flag words, transform. */
const ADOBE_LENGTH = 12;
/** « JFIF\0 », version, units, two densities; the thumbnail's size set to 0. */
const JFIF_LENGTH = 14;

const SOS = 0xda;
const EOI = 0xd9;
const DHT = 0xc4;
const DAC = 0xcc;
const DQT = 0xdb;
const DRI = 0xdd;
/** A start of frame: SOF0 to SOF15, without the three codes that are not one. */
const isFrame = (code: number) => code >= 0xc0 && code <= 0xcf && code !== DHT && code !== 0xc8 && code !== DAC;
const isTable = (code: number) => code === DHT || code === DQT || code === DRI || code === DAC;
const isApp = (code: number) => code >= 0xe0 && code <= 0xef;
const COM = 0xfe;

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

function writeHeader(out: Output, code: number, bodyLength: number): void {
  const length = bodyLength + 2;
  out.byte(0xff, code, length >> 8, length & 0xff);
}

/** An APPn segment: written reduced, as it is, or not at all. Returns whether it held the orientation. */
function writeApp(out: Output, code: number, body: Uint8Array, exifKept: boolean): boolean {
  if (code === 0xe0 && startsWith(body, JFIF) && body.length >= JFIF_LENGTH) {
    writeHeader(out, code, JFIF_LENGTH);
    out.write(body.subarray(0, JFIF_LENGTH - 2));
    out.byte(0, 0);
    return false;
  }
  if (code === 0xe1 && !exifKept) {
    const orientation = exifOrientation(body);
    if (orientation === null) {
      return false;
    }
    // TIFF header, big-endian, IFD0 at 8; one entry: 0x0112, SHORT, count 1, the value; no next IFD.
    const minimal = [0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
    writeHeader(out, code, EXIF.length + minimal.length);
    out.write(EXIF);
    out.byte(...minimal);
    return true;
  }
  if (code === 0xe2 && startsWith(body, ICC)) {
    writeHeader(out, code, body.length);
    out.write(body);
  }
  if (code === 0xee && startsWith(body, ADOBE) && body.length >= ADOBE_LENGTH) {
    writeHeader(out, code, ADOBE_LENGTH);
    out.write(body.subarray(0, ADOBE_LENGTH));
  }
  return false;
}

function normalizeJpeg(b: Uint8Array): Uint8Array {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) {
    fail('no start of image');
  }
  const out = new Output(b.length);
  out.byte(0xff, 0xd8);
  let segments = 0;
  let frame = false;
  let scans = 0;
  /** A table met since the last scan: allowed only if another scan follows. */
  let tableAfterScan = false;
  let exifKept = false;
  let i = 2;
  for (;;) {
    if (i >= b.length || b[i] !== 0xff) {
      fail('a marker was expected');
    }
    // Fill bytes before a marker: at most a few, as encoders write them.
    const fillStart = i;
    while (i < b.length && b[i] === 0xff) {
      i++;
    }
    if (i - fillStart > 8) {
      fail('too many fill bytes');
    }
    if (i >= b.length) {
      fail('truncated marker');
    }
    const code = b[i]!;
    i++;
    if (++segments > MAX_JPEG_SEGMENTS) {
      fail('too many segments');
    }
    if (code === EOI) {
      if (scans === 0) {
        fail('no image data');
      }
      if (tableAfterScan) {
        fail('a table after the last scan');
      }
      // The end of the image: anything after it is not the image, and goes.
      out.byte(0xff, EOI);
      return out.result();
    }
    if (!(isFrame(code) || isTable(code) || code === SOS || isApp(code) || code === COM)) {
      fail('a marker outside the allowlist');
    }
    if (i + 2 > b.length) {
      fail('truncated length');
    }
    const length = (b[i]! << 8) | b[i + 1]!;
    if (length < 2 || i + length > b.length) {
      fail('a length runs past the end');
    }
    const bodyStart = i + 2;
    const body = b.subarray(bodyStart, i + length);
    i += length;

    if (isApp(code)) {
      exifKept = writeApp(out, code, body, exifKept) || exifKept;
      continue;
    }
    if (code === COM) {
      continue;
    }
    if (isFrame(code)) {
      if (frame || scans > 0) {
        fail('a second frame');
      }
      frame = true;
    } else if (isTable(code)) {
      if (body.length === 0) {
        fail('an empty table');
      }
      tableAfterScan = scans > 0;
    } else {
      // A scan: a header of 1 to 4 components, then its data.
      const components = body[0] ?? 0;
      if (!frame || components < 1 || components > 4 || body.length !== 4 + 2 * components) {
        fail('a scan without a frame, or a malformed one');
      }
      scans++;
      tableAfterScan = false;
    }
    out.byte(0xff, code);
    out.copy(b, bodyStart - 2, bodyStart + body.length);

    if (code === SOS) {
      // The scan's data, up to the next marker that is not a stuffed 0xFF or a restart.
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
      out.copy(b, start, i);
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
const fourcc = (b: Uint8Array, at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);

function normalizePng(b: Uint8Array): Uint8Array {
  if (!startsWith(b, PNG_SIGNATURE)) {
    fail('no PNG signature');
  }
  const out = new Output(b.length);
  out.write(PNG_SIGNATURE);
  let i = PNG_SIGNATURE.length;
  let chunks = 0;
  for (;;) {
    if (i + 12 > b.length) {
      fail('truncated chunk');
    }
    if (++chunks > MAX_CHUNKS) {
      fail('too many chunks');
    }
    const length = b[i]! * 0x1000000 + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;
    if (length > 0x7fffffff || !(isLetter(b[i + 4]!) && isLetter(b[i + 5]!) && isLetter(b[i + 6]!) && isLetter(b[i + 7]!))) {
      fail('a chunk is malformed');
    }
    const end = i + 12 + length;
    if (end > b.length) {
      fail('a length runs past the end');
    }
    const type = fourcc(b, i + 4);
    if (chunks === 1 && type !== 'IHDR') {
      fail('no header first');
    }
    if (PNG_KEPT.has(type)) {
      out.copy(b, i, end);
    }
    i = end;
    if (type === 'IEND') {
      return out.result();
    }
  }
}

// ── WebP ─────────────────────────────────────────────────────────────────────

const WEBP_KEPT = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
/** Inside an animation frame: its image, nothing else. */
const FRAME_KEPT = new Set(['VP8 ', 'VP8L', 'ALPH']);
const IMAGE = new Set(['VP8 ', 'VP8L', 'ANMF']);
/** An ANMF chunk's own header, before its sub-chunks. */
const FRAME_HEADER = 16;
/** VP8X flags: EXIF and XMP present. */
const VP8X_METADATA = 0x08 | 0x04;

const u32le = (b: Uint8Array, at: number) => b[at]! + (b[at + 1]! << 8) + (b[at + 2]! << 16) + b[at + 3]! * 0x1000000;

function patchU32le(out: Output, at: number, value: number): void {
  for (let shift = 0; shift < 4; shift++) {
    out.set(at + shift, (value >>> (8 * shift)) & 0xff);
  }
}

interface Counter {
  chunks: number;
}

/**
 * The chunks of `b` from `start` to `end`, the allowed ones written. Each
 * chunk written keeps its even length. Returns whether an image chunk was met.
 */
function writeWebpChunks(b: Uint8Array, start: number, end: number, out: Output, kept: Set<string>, counter: Counter, inFrame: boolean): boolean {
  let image = false;
  let i = start;
  while (i < end) {
    if (i + 8 > end) {
      fail('truncated chunk');
    }
    if (++counter.chunks > MAX_CHUNKS) {
      fail('too many chunks');
    }
    const name = fourcc(b, i);
    const size = u32le(b, i + 4);
    const dataEnd = i + 8 + size;
    if (dataEnd > end) {
      fail('a size runs past the end');
    }
    // Chunks are padded to an even length; the last may lack its pad.
    const next = Math.min(dataEnd + (size & 1), end);
    if (!inFrame && i === start && name !== 'VP8 ' && name !== 'VP8L' && name !== 'VP8X') {
      fail('no image first');
    }
    if (kept.has(name)) {
      image ||= IMAGE.has(name);
      if (name === 'ANMF') {
        if (size < FRAME_HEADER) {
          fail('a frame too short');
        }
        const sizeAt = out.at + 4;
        out.copy(b, i, i + 8 + FRAME_HEADER);
        const framed = writeWebpChunks(b, i + 8 + FRAME_HEADER, dataEnd, out, FRAME_KEPT, counter, true);
        if (!framed) {
          fail('a frame without an image');
        }
        // The frame's own size, now that some of its chunks may be gone; padded if odd.
        const written = out.at - sizeAt - 4;
        patchU32le(out, sizeAt, written);
        if (written & 1) {
          out.byte(0);
        }
      } else {
        const flagsAt = out.at + 8;
        out.copy(b, i, dataEnd);
        if (name === 'VP8X' && size >= 1) {
          out.set(flagsAt, b[i + 8]! & ~VP8X_METADATA);
        }
        if (size & 1) {
          out.byte(0);
        }
      }
    }
    i = next;
  }
  return image;
}

function normalizeWebp(b: Uint8Array): Uint8Array {
  if (b.length < 12 || !startsWith(b, ascii('RIFF')) || !startsWith(b, ascii('WEBP'), 8)) {
    fail('no WebP header');
  }
  const riffEnd = 8 + u32le(b, 4);
  if (riffEnd > b.length || riffEnd < 12) {
    fail('the RIFF size runs past the end');
  }
  const out = new Output(b.length);
  out.copy(b, 0, 12);
  const image = writeWebpChunks(b, 12, riffEnd, out, WEBP_KEPT, { chunks: 0 }, false);
  if (!image) {
    fail('no image data');
  }
  patchU32le(out, 4, out.at - 8);
  return out.result();
}
