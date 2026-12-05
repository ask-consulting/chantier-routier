import { crc32 } from 'node:zlib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { exifOrientation, normalizeImage, UnreadableImageError } from './image-metadata';

/**
 * Real images, made by sharp and decoded by it again; what a phone or a
 * camera adds to them is written by hand below, each piece carrying a
 * SENTINEL that must not come out.
 */

const SENTINEL = 'SENTINEL';
const has = (bytes: Uint8Array, text: string) => Buffer.from(bytes).includes(Buffer.from(text, 'latin1'));

// ── What a camera writes ─────────────────────────────────────────────────────

/** An EXIF block, little- or big-endian: make, orientation, and a sub-block of its own. */
function exifBody(orientation: number, little = true): Buffer {
  const u16 = (value: number) => {
    const b = Buffer.alloc(2);
    if (little) {
      b.writeUInt16LE(value);
    } else {
      b.writeUInt16BE(value);
    }
    return b;
  };
  const u32 = (value: number) => {
    const b = Buffer.alloc(4);
    if (little) {
      b.writeUInt32LE(value);
    } else {
      b.writeUInt32BE(value);
    }
    return b;
  };
  const entry = (tag: number, type: number, count: number, value: Buffer) =>
    Buffer.concat([u16(tag), u16(type), u32(count), Buffer.concat([value, Buffer.alloc(4)]).subarray(0, 4)]);
  const make = Buffer.from(`${SENTINEL}-MAKE\0`, 'latin1');
  // Layout: header (8), IFD0 (2 + 3 × 12 + 4 = 42), sub-IFD (2 + 2 × 12 + 4 = 30), make, values.
  const ifd0 = 8;
  const sub = ifd0 + 42;
  const makeAt = sub + 30;
  const latitudeAt = makeAt + make.length;
  const tiff = Buffer.concat([
    Buffer.from(little ? 'II' : 'MM', 'latin1'),
    u16(42),
    u32(ifd0),
    u16(3),
    entry(0x010f, 2, make.length, u32(makeAt)),
    entry(0x0112, 3, 1, u16(orientation)),
    entry(0x8825, 4, 1, u32(sub)),
    u32(0),
    u16(2),
    entry(0x0001, 2, 2, Buffer.from('N\0', 'latin1')),
    entry(0x0002, 5, 3, u32(latitudeAt)),
    u32(0),
    make,
    // Three rationals.
    ...[36, 1, 48, 1, 7, 1].map(u32),
  ]);
  return Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
}

const jpegSegment = (code: number, body: Buffer) => {
  const header = Buffer.from([0xff, code, 0, 0]);
  header.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([header, body]);
};

/** A JPEG as a phone sends it: EXIF, XMP, IPTC, a maker segment, a comment, and data after its end. */
function withCameraJpeg(image: Buffer, orientation = 6): Buffer {
  const added = Buffer.concat([
    jpegSegment(0xe1, exifBody(orientation)),
    jpegSegment(0xe1, Buffer.from(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>${SENTINEL}-XMP</x:xmpmeta>`, 'latin1')),
    jpegSegment(0xed, Buffer.from(`Photoshop 3.0\0${SENTINEL}-IPTC`, 'latin1')),
    jpegSegment(0xe5, Buffer.from(`${SENTINEL}-MAKERNOTE`, 'latin1')),
    jpegSegment(0xfe, Buffer.from(`${SENTINEL}-COMMENT`, 'latin1')),
  ]);
  return Buffer.concat([image.subarray(0, 2), added, image.subarray(2), Buffer.from(`${SENTINEL}-TRAILER`, 'latin1')]);
}

const pngChunk = (type: string, data: Buffer) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};

/** The chunks of a PNG, by name. */
function pngChunks(png: Uint8Array): string[] {
  const b = Buffer.from(png);
  const names: string[] = [];
  for (let at = 8; at < b.length; at += 12 + b.readUInt32BE(at)) {
    names.push(b.toString('latin1', at + 4, at + 8));
  }
  return names;
}

function withCameraPng(image: Buffer): Buffer {
  const end = image.length - 12;
  return Buffer.concat([
    image.subarray(0, end),
    pngChunk('tEXt', Buffer.from(`Comment\0${SENTINEL}-TEXT`, 'latin1')),
    pngChunk('iTXt', Buffer.from(`XML:com.adobe.xmp\0\0\0\0\0${SENTINEL}-XMP`, 'latin1')),
    pngChunk('zTXt', Buffer.from(`Author\0\0${SENTINEL}`, 'latin1')),
    pngChunk('eXIf', exifBody(6).subarray(6)),
    pngChunk('tIME', Buffer.from([0x07, 0xea, 12, 5, 8, 0, 0])),
    image.subarray(end),
    Buffer.from(`${SENTINEL}-TRAILER`, 'latin1'),
  ]);
}

/** The chunks of a WebP, by name, and its VP8X flags. */
function webpChunks(webp: Uint8Array): { names: string[]; flags: number | null } {
  const b = Buffer.from(webp);
  const names: string[] = [];
  let flags: number | null = null;
  for (let at = 12; at < 8 + b.readUInt32LE(4); ) {
    const name = b.toString('latin1', at, at + 4);
    const size = b.readUInt32LE(at + 4);
    if (name === 'VP8X') {
      flags = b[at + 8]!;
    }
    names.push(name);
    at += 8 + size + (size & 1);
  }
  return { names, flags };
}

function webpChunk(name: string, data: Buffer) {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(data.length);
  return Buffer.concat([Buffer.from(name, 'latin1'), size, data, data.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}

/** A WebP with EXIF and XMP, said in its flags, and data after the RIFF. */
function withCameraWebp(image: Buffer): Buffer {
  const body = Buffer.concat([
    image.subarray(12),
    webpChunk('EXIF', exifBody(6).subarray(6)),
    webpChunk('XMP ', Buffer.from(`<x:xmpmeta>${SENTINEL}-XMP</x:xmpmeta>`, 'latin1')),
    webpChunk('ZZZZ', Buffer.from(`${SENTINEL}-UNKNOWN`, 'latin1')),
  ]);
  // EXIF and XMP announced in the VP8X flags, as a camera app does.
  const vp8x = body.indexOf('VP8X');
  body[vp8x + 8] = body[vp8x + 8]! | 0x0c;
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length + 4);
  return Buffer.concat([Buffer.from('RIFF', 'latin1'), size, Buffer.from('WEBP', 'latin1'), body, Buffer.from(`${SENTINEL}-TRAILER`, 'latin1')]);
}

// ── Images ───────────────────────────────────────────────────────────────────

const picture = () =>
  sharp({ create: { width: 48, height: 32, channels: 3, background: { r: 200, g: 60, b: 40 } } }).composite([
    { input: { create: { width: 16, height: 16, channels: 3, background: { r: 20, g: 90, b: 200 } } }, left: 4, top: 8 },
  ]);
const pixels = async (image: Uint8Array) => sharp(Buffer.from(image)).raw().toBuffer();

const jpeg = (progressive = false) => picture().withIccProfile('p3').jpeg({ progressive }).toBuffer();
const png = () => picture().withIccProfile('p3').png().toBuffer();
const webp = () => picture().withIccProfile('p3').webp({ lossless: true }).toBuffer();

describe('a photo keeps its pixels, its colours and which way up it is — nothing else', () => {
  it.each([false, true])('a JPEG (progressive: %s)', async (progressive) => {
    const image = await jpeg(progressive);
    const sent = withCameraJpeg(image);

    const kept = normalizeImage(sent, 'image/jpeg');

    expect(has(sent, SENTINEL)).toBe(true);
    expect(has(kept, SENTINEL)).toBe(false);
    expect(has(kept, 'http://ns.adobe.com')).toBe(false);
    const read = await sharp(Buffer.from(kept)).metadata();
    expect(read.orientation).toBe(6);
    expect(read.icc).toEqual((await sharp(image).metadata()).icc);
    expect(read.exif?.length).toBeLessThan(40);
    expect(await pixels(kept)).toEqual(await pixels(image));
  });

  it('a JPEG upright carries no EXIF at all, and keeps no JFIF thumbnail', async () => {
    const image = await jpeg();
    const thumb = Buffer.concat([Buffer.from('JFIF\0', 'latin1'), Buffer.from([1, 2, 0, 0, 72, 0, 72, 1, 1]), Buffer.from(`${SENTINEL}`, 'latin1')]);
    const sent = Buffer.concat([image.subarray(0, 2), jpegSegment(0xe0, thumb), withCameraJpeg(image, 1).subarray(2)]);

    const kept = normalizeImage(sent, 'image/jpeg');

    expect(has(kept, SENTINEL)).toBe(false);
    expect((await sharp(Buffer.from(kept)).metadata()).exif).toBeUndefined();
    expect(await pixels(kept)).toEqual(await pixels(image));
  });

  it('reads the orientation in either byte order, and nowhere else than where EXIF puts it', () => {
    expect(exifOrientation(exifBody(8, true))).toBe(8);
    expect(exifOrientation(exifBody(3, false))).toBe(3);
    expect(exifOrientation(exifBody(1))).toBeNull();
    expect(exifOrientation(exifBody(9))).toBeNull();
    expect(exifOrientation(Buffer.from('Exif\0\0XX', 'latin1'))).toBeNull();
    expect(exifOrientation(exifBody(6).subarray(0, 20))).toBeNull();
    expect(exifOrientation(Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1'))).toBeNull();
  });

  it('a PNG keeps its colour profile, not its text, EXIF or date', async () => {
    const image = await png();
    const sent = withCameraPng(image);

    const kept = normalizeImage(sent, 'image/png');

    expect(pngChunks(sent)).toEqual(expect.arrayContaining(['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME']));
    expect(pngChunks(kept)).toEqual(pngChunks(image));
    expect(pngChunks(kept)).toContain('iCCP');
    expect(has(kept, SENTINEL)).toBe(false);
    expect(Buffer.from(kept)).toEqual(image);
  });

  it('a WebP keeps its colour profile, loses its EXIF and XMP, and says so in its flags', async () => {
    const image = await webp();
    const sent = withCameraWebp(image);

    const kept = normalizeImage(sent, 'image/webp');

    expect(webpChunks(sent).names).toEqual(expect.arrayContaining(['EXIF', 'XMP ']));
    expect(webpChunks(kept)).toEqual({ names: webpChunks(image).names, flags: webpChunks(image).flags });
    expect(webpChunks(kept).names).toContain('ICCP');
    expect(has(kept, SENTINEL)).toBe(false);
    expect(await pixels(kept)).toEqual(await pixels(image));
  });

  it('leaves a PDF or a spreadsheet as it is', () => {
    const pdf = Buffer.from(`%PDF-1.7 ${SENTINEL}`, 'latin1');
    expect(normalizeImage(pdf, 'application/pdf')).toBe(pdf);
  });

  it('gives back what it already cleaned unchanged', async () => {
    for (const [image, type] of [
      [withCameraJpeg(await jpeg(true)), 'image/jpeg'],
      [withCameraPng(await png()), 'image/png'],
      [withCameraWebp(await webp()), 'image/webp'],
    ] as const) {
      const once = normalizeImage(image, type);
      expect(normalizeImage(once, type)).toEqual(once);
    }
  });
});

describe('a file whose structure does not hold is refused, never looped on', () => {
  const unreadable = (bytes: Uint8Array, type: string) => expect(() => normalizeImage(bytes, type)).toThrow(UnreadableImageError);

  it('a JPEG with a length past its end, too short, a scan that never ends, no end, or a second start', async () => {
    const image = withCameraJpeg(await jpeg());
    const soi = Buffer.from([0xff, 0xd8]);
    // Refused where the length is read, not further on by chance.
    expect(() => normalizeImage(Buffer.concat([soi, Buffer.from([0xff, 0xe1, 0xff, 0xff, 0x00])]), 'image/jpeg')).toThrow('a length runs past the end');
    unreadable(Buffer.concat([soi, Buffer.from([0xff, 0xe1, 0x00, 0x01])]), 'image/jpeg');
    unreadable(Buffer.concat([soi, Buffer.from([0xff, 0xda, 0x00, 0x02, 1, 2, 3])]), 'image/jpeg');
    unreadable(image.subarray(0, image.indexOf(Buffer.from([0xff, 0xd9]))), 'image/jpeg');
    unreadable(Buffer.concat([soi, soi, image.subarray(2)]), 'image/jpeg');
    unreadable(Buffer.concat([soi, Buffer.from('not a marker')]), 'image/jpeg');
    unreadable(Buffer.concat([soi, Buffer.from([0xff, 0xd9])]), 'image/jpeg');
    unreadable(Buffer.from([0xff, 0xd8]), 'image/jpeg');
  });

  it('a JPEG whose EXIF holds a whole other JPEG: all of it goes', async () => {
    const image = await jpeg();
    const inner = withCameraJpeg(image);
    const sent = Buffer.concat([image.subarray(0, 2), jpegSegment(0xe1, Buffer.concat([exifBody(1), inner.subarray(0, 60_000)])), image.subarray(2)]);
    const kept = normalizeImage(sent, 'image/jpeg');
    expect(has(kept, SENTINEL)).toBe(false);
    expect(await pixels(kept)).toEqual(await pixels(image));
  });

  it('keeps restart markers and stuffed bytes inside a scan', () => {
    const scan = Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xd7, 0x78]);
    const sent = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02]), scan, Buffer.from([0xff, 0xd9])]);
    expect(Buffer.from(normalizeImage(sent, 'image/jpeg'))).toEqual(sent);
  });

  it('a PNG with a chunk past its end, a huge length, a name that is not one, no header first, or no end', async () => {
    const image = await png();
    const header = image.subarray(0, 8);
    unreadable(image.subarray(0, image.length - 12), 'image/png');
    unreadable(Buffer.concat([header, Buffer.from([0xff, 0xff, 0xff, 0xff]), Buffer.from('IHDR', 'latin1'), Buffer.alloc(20)]), 'image/png');
    unreadable(Buffer.concat([header, Buffer.from([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x00]), Buffer.alloc(20)]), 'image/png');
    unreadable(Buffer.concat([header, pngChunk('tEXt', Buffer.from('a\0b')), image.subarray(8)]), 'image/png');
    const big = Buffer.from(image);
    // The length of the chunk after the header (8 + 25 bytes in), past the end.
    big.writeUInt32BE(1 << 20, 8 + 25);
    unreadable(big, 'image/png');
  });

  it('a WebP with a size past its end, a chunk past the RIFF, no image first, or no image at all', async () => {
    const image = await webp();
    const tooBig = Buffer.from(image);
    tooBig.writeUInt32LE(image.length * 2, 4);
    unreadable(tooBig, 'image/webp');
    const chunkTooBig = Buffer.from(image);
    chunkTooBig.writeUInt32LE(image.length, 16);
    unreadable(chunkTooBig, 'image/webp');
    const riff = (body: Buffer) => {
      const size = Buffer.alloc(4);
      size.writeUInt32LE(body.length + 4);
      return Buffer.concat([Buffer.from('RIFF'), size, Buffer.from('WEBP'), body]);
    };
    unreadable(riff(webpChunk('EXIF', Buffer.from(SENTINEL))), 'image/webp');
    unreadable(riff(webpChunk('VP8X', Buffer.alloc(10))), 'image/webp');
    unreadable(Buffer.from('RIFF'), 'image/webp');
  });

  it('cut at any byte, or with bytes changed at random: refused or cleaned, never anything else', async () => {
    const samples = [
      [withCameraJpeg(await jpeg(true)), 'image/jpeg'],
      [withCameraPng(await png()), 'image/png'],
      [withCameraWebp(await webp()), 'image/webp'],
    ] as const;
    let seed = 7;
    const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31;
    for (const [image, type] of samples) {
      const attempts: Buffer[] = [];
      for (let end = 0; end < image.length; end++) {
        attempts.push(image.subarray(0, end));
      }
      for (let round = 0; round < 3000; round++) {
        const changed = Buffer.from(image);
        for (let flips = 1 + Math.floor(random() * 4); flips > 0; flips--) {
          changed[Math.floor(random() * changed.length)] = Math.floor(random() * 256);
        }
        attempts.push(changed);
      }
      for (const attempt of attempts) {
        try {
          const kept = normalizeImage(attempt, type);
          expect(kept.length).toBeLessThanOrEqual(attempt.length + 64);
        } catch (error) {
          expect(error).toBeInstanceOf(UnreadableImageError);
        }
      }
    }
  });

  it('ten megabytes built to slow it down are answered at once', () => {
    const tenMegabytes = 10 * 1024 * 1024;
    const started = performance.now();
    unreadable(Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(tenMegabytes, 0xff)]), 'image/jpeg');
    unreadable(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02]), Buffer.alloc(tenMegabytes, 0x00)]), 'image/jpeg');
    unreadable(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02]), Buffer.alloc(tenMegabytes).fill(Buffer.from([0xff, 0x00]))]), 'image/jpeg');
    // Fifty thousand empty chunks of no known kind, then an end: read through, nothing kept.
    const many = Buffer.concat([pngChunk('IHDR', Buffer.alloc(13)), Buffer.concat(Array.from({ length: 50_000 }, () => pngChunk('zzZz', Buffer.alloc(0))))]);
    expect(pngChunks(normalizeImage(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), many, pngChunk('IEND', Buffer.alloc(0))]), 'image/png'))).toEqual(['IHDR', 'IEND']);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
